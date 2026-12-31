//! Option: fully collateralised options whose terms stay private.
//!
//! The contract holds the traders' dollars and stores commitments, never
//! terms. Zero-knowledge proofs show that both sides are funded and that
//! payouts follow the agreed terms at the recorded price. There is no owner
//! and no upgrade: the code and the addresses below are fixed at deployment.
#![no_std]

mod error;
mod event;
mod oracle;
mod tree;
mod vault;
mod verifier;

#[cfg(test)]
mod fixture;
#[cfg(test)]
mod test;

use error::{ensure, Error};
use event::{TradeClosed, TradeOpened, TradeSettled, TradeTransferred};
use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error, Address, Bytes, BytesN, Env, IntoVal,
    Val, Vec, U256,
};

const MAX_TERM: u64 = 33 * 86_400;
/// Keep every entry for longer than the longest trade.
const TTL_THRESHOLD: u32 = 800_000;
const TTL: u32 = 1_100_000;

const OPEN: u32 = 1;
const SETTLED: u32 = 2;
const CLOSED: u32 = 3;
const TRANSFERRED: u32 = 4;
/// Public signals of a settlement proof, before the contract adds the prices.
const SETTLEMENT_SIGNALS: u32 = 4;

/// The contracts this venue depends on.
#[contracttype]
#[derive(Clone)]
pub struct Config {
    /// The Stellar asset contract of the dollar that backs every note.
    pub token: Address,
    pub crypto_feed: Address,
    pub fiat_feed: Address,
    /// The second source, which can veto a price.
    pub reference_feed: Address,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Config,
    Empty,
    Tree,
    Root(U256),
    Leaves(u32),
    Nullifiers(u32),
    Spent(U256),
    Trade(U256),
    Holder(U256),
    Price(u64, u32),
}

fn config(e: &Env) -> Config {
    e.storage().instance().get(&Key::Config).unwrap()
}

fn save<T: IntoVal<Env, Val>>(e: &Env, key: Key, value: T) {
    let store = e.storage().persistent();
    store.set(&key, &value);
    store.extend_ttl(&key, TTL_THRESHOLD, TTL);
}

fn num(e: &Env, value: u64) -> U256 {
    U256::from_u128(e, value.into())
}

fn signal(e: &Env, signals: &Vec<U256>, index: u32) -> U256 {
    signals
        .get(index)
        .unwrap_or_else(|| panic_with_error!(e, Error::InvalidSignals))
}

fn amount(e: &Env, signals: &Vec<U256>, index: u32) -> u64 {
    signal(e, signals, index)
        .to_u128()
        .and_then(|value| value.try_into().ok())
        .unwrap_or_else(|| panic_with_error!(e, Error::InvalidSignals))
}

fn trade_status(e: &Env, id: &U256) -> u32 {
    let key = Key::Trade(id.clone());
    e.storage().persistent().get(&key).unwrap_or(0)
}

fn ensure_open(e: &Env, id: &U256) {
    ensure(e, trade_status(e, id) == OPEN, Error::TradeNotOpen);
}

#[contract]
pub struct OptionMarket;

#[contractimpl]
impl OptionMarket {
    pub fn __constructor(e: Env, config: Config) {
        e.storage().instance().set(&Key::Config, &config);
        tree::initialize(&e);
    }

    pub fn config(e: Env) -> Config {
        config(&e)
    }

    /// Move dollars into a private note and return its commitment.
    pub fn deposit(e: Env, user: Address, owner: U256, salt: U256, value: u64) -> U256 {
        vault::deposit(&e, user, owner, salt, value)
    }

    /// Spend up to two notes: pay `to` a public amount and issue two notes.
    /// This withdraws, merges, splits and pays privately.
    pub fn spend(e: Env, to: Address, p: BytesN<256>, s: Vec<U256>) {
        vault::spend(&e, to, p, &s);
    }

    /// The number of note pairs and the current root.
    pub fn tree(e: Env) -> (u32, U256) {
        let tree = tree::read(&e);
        (tree.pairs, tree.roots.last().unwrap())
    }

    /// One page of note commitments, in the order they were added.
    pub fn leaves(e: Env, page: u32) -> Vec<U256> {
        tree::page(&e, &Key::Leaves(page))
    }

    /// One page of spent notes' nullifiers, in the order they were spent.
    pub fn nullifiers(e: Env, page: u32) -> Vec<U256> {
        tree::page(&e, &Key::Nullifiers(page))
    }

    pub fn spent(e: Env, nullifier: U256) -> bool {
        vault::is_spent(&e, nullifier)
    }

    /// 0 for an unknown trade, 1 open, 2 settled, 3 closed early, 4 continued
    /// under a new holder.
    pub fn status(e: Env, id: U256) -> u32 {
        trade_status(&e, &id)
    }

    /// The new public key after a transfer.
    pub fn holder(e: Env, id: U256) -> Option<U256> {
        e.storage().persistent().get(&Key::Holder(id))
    }

    /// Open a trade from the buyer's and the seller's funding proofs.
    ///
    /// Signals: trade, two nullifiers, change note, expiry, deadline, side,
    /// tree root.
    pub fn open(e: Env, bp: BytesN<256>, b: Vec<U256>, sp: BytesN<256>, s: Vec<U256>) {
        let trade = signal(&e, &b, 0);
        let expiry = amount(&e, &b, 4);
        let deadline = amount(&e, &b, 5);
        let same_trade = signal(&e, &s, 0) == trade
            && amount(&e, &s, 4) == expiry
            && amount(&e, &s, 5) == deadline;
        let both_sides = amount(&e, &b, 6) == 0 && amount(&e, &s, 6) == 1;
        ensure(&e, same_trade && both_sides, Error::TradeMismatch);

        let now = e.ledger().timestamp();
        ensure(
            &e,
            expiry.is_multiple_of(oracle::INTERVAL) && expiry <= now + MAX_TERM,
            Error::InvalidExpiry,
        );
        ensure(&e, now < deadline && deadline < expiry, Error::QuoteExpired);
        ensure(&e, trade_status(&e, &trade) == 0, Error::TradeExists);

        verifier::check(&e, verifier::FUND, bp, &b);
        verifier::check(&e, verifier::FUND, sp, &s);
        vault::nullify(&e, &b, 1, 7);
        vault::nullify(&e, &s, 1, 7);
        tree::insert(&e, signal(&e, &b, 3), signal(&e, &s, 3));
        save(&e, Key::Trade(trade.clone()), OPEN);
        e.storage().instance().extend_ttl(TTL_THRESHOLD, TTL);
        TradeOpened { trade, expiry }.publish(&e);
    }

    /// End a trade early at a payout both traders have agreed to.
    ///
    /// Signals: trade, buyer's payout note, seller's payout note, side, and
    /// the time until which the offer stands.
    pub fn close(e: Env, bp: BytesN<256>, b: Vec<U256>, sp: BytesN<256>, s: Vec<U256>) {
        for i in [0, 1, 2, 4] {
            let agreed = signal(&e, &b, i) == signal(&e, &s, i);
            ensure(&e, agreed, Error::TradeMismatch);
        }
        let both_sides = amount(&e, &b, 3) == 0 && amount(&e, &s, 3) == 1;
        ensure(&e, both_sides, Error::TradeMismatch);
        let stands = e.ledger().timestamp() < amount(&e, &b, 4);
        ensure(&e, stands, Error::QuoteExpired);
        let trade = signal(&e, &b, 0);
        ensure_open(&e, &trade);

        verifier::check(&e, verifier::CLOSE, bp, &b);
        verifier::check(&e, verifier::CLOSE, sp, &s);
        tree::insert(&e, signal(&e, &b, 1), signal(&e, &b, 2));
        save(&e, Key::Trade(trade.clone()), CLOSED);
        TradeClosed { trade }.publish(&e);
    }

    /// Sell one side of an open trade. The other trader does not have to
    /// agree, because the collateral already covers every outcome.
    ///
    /// Transfer signals: trade, the trade it becomes, the new holder's key,
    /// the payment note, and the time until which the offer stands. The
    /// payment is a spending proof that issues that note and names this sale.
    pub fn transfer(e: Env, tp: BytesN<256>, t: Vec<U256>, pp: BytesN<256>, p: Vec<U256>) {
        let trade = signal(&e, &t, 0);
        let next = signal(&e, &t, 1);
        let holder = signal(&e, &t, 2);
        let until = amount(&e, &t, 4);
        ensure(&e, e.ledger().timestamp() < until, Error::QuoteExpired);
        ensure_open(&e, &trade);
        ensure(&e, trade_status(&e, &next) == 0, Error::TradeExists);

        let mut sale = next.to_be_bytes();
        sale.append(&Bytes::from_array(&e, &until.to_be_bytes()));
        let expected = vault::context(&e, vault::PURCHASE, &sale);
        let pays_for_this = signal(&e, &p, 2) == signal(&e, &t, 3)
            && amount(&e, &p, 5) == 0
            && vault::has_context(&e, &p, &expected);
        ensure(&e, pays_for_this, Error::TradeMismatch);

        verifier::check(&e, verifier::TRANSFER, tp, &t);
        verifier::check(&e, verifier::SPEND, pp, &p);
        vault::nullify(&e, &p, 0, 4);
        tree::insert(&e, signal(&e, &p, 2), signal(&e, &p, 3));
        save(&e, Key::Trade(trade.clone()), TRANSFERRED);
        save(&e, Key::Holder(trade.clone()), holder.clone());
        save(&e, Key::Trade(next.clone()), OPEN);
        TradeTransferred {
            trade,
            next,
            holder,
        }
        .publish(&e);
    }

    /// Record the prices at `expiry` for markets `start..end`.
    pub fn sample(e: Env, expiry: u64, start: u32, end: u32) {
        oracle::sample(&e, expiry, start, end)
    }

    /// Every market's price at `expiry`, in circuit order.
    pub fn batch(e: Env, expiry: u64) -> Vec<U256> {
        oracle::batch(&e, expiry)
    }

    /// Pay both traders. Either one, or anyone holding the proof, may call it.
    ///
    /// Signals: trade, buyer's payout note, seller's payout note, expiry. The
    /// contract adds all 25 prices itself, so the caller can neither choose a
    /// price nor reveal which market was traded.
    pub fn settle(e: Env, p: BytesN<256>, s: Vec<U256>) {
        ensure(&e, s.len() == SETTLEMENT_SIGNALS, Error::InvalidSignals);
        let trade = signal(&e, &s, 0);
        ensure_open(&e, &trade);
        let expiry = amount(&e, &s, 3);
        ensure(&e, e.ledger().timestamp() >= expiry, Error::NotExpired);

        let mut signals = s.clone();
        signals.append(&oracle::batch(&e, expiry));
        verifier::check(&e, verifier::SETTLE, p, &signals);
        tree::insert(&e, signal(&e, &s, 1), signal(&e, &s, 2));
        save(&e, Key::Trade(trade.clone()), SETTLED);
        TradeSettled { trade }.publish(&e);
    }
}
