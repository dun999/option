//! Option: fully collateralised options whose terms stay private.
//!
//! The contract stores commitments, never terms. Zero-knowledge proofs show
//! that both sides are funded and that payouts follow the agreed terms at the
//! recorded price.
#![no_std]

mod error;
mod event;
mod oracle;
mod vault;
mod verifier;

#[cfg(test)]
mod fixture;
#[cfg(test)]
mod test;

use error::{ensure, Error};
use event::{TradeOpened, TradeSettled};
use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error, Address, BytesN, Env, IntoVal, Val,
    Vec, U256,
};

const FAUCET_AMOUNT: u64 = 10_000_000_000;
const MAX_TERM: u64 = 33 * 86_400;
/// Keep every entry for longer than the longest trade.
const TTL_THRESHOLD: u32 = 800_000;
const TTL: u32 = 1_100_000;

const OPEN: u32 = 1;
const SETTLED: u32 = 2;
/// Public signals of a settlement proof, before the contract adds the prices.
const SETTLEMENT_SIGNALS: u32 = 5;

#[contracttype]
#[derive(Clone)]
enum Key {
    Balance(Address),
    Note(U256),
    Spent(U256),
    Recent,
    Trade(U256),
    Price(u64, u32),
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

#[contract]
pub struct OptionMarket;

#[contractimpl]
impl OptionMarket {
    /// Credit test dollars. This deployment holds no real asset.
    pub fn faucet(e: Env, user: Address) {
        user.require_auth();
        vault::credit(&e, user, FAUCET_AMOUNT);
    }

    pub fn balance(e: Env, user: Address) -> u64 {
        vault::balance(&e, user)
    }

    /// Move a public balance into a private note and return its commitment.
    pub fn deposit(e: Env, user: Address, owner: U256, salt: U256, value: u64) -> U256 {
        vault::deposit(&e, user, owner, salt, value)
    }

    /// The latest note commitments, which wallets use as decoys.
    pub fn recent(e: Env) -> Vec<U256> {
        vault::recent(&e)
    }

    /// Whether a note exists and its nullifier is unused.
    pub fn note(e: Env, id: U256, nf: U256) -> bool {
        vault::is_unspent(&e, id, nf)
    }

    /// 0 for an unknown trade, 1 for an open one, 2 for a settled one.
    pub fn status(e: Env, id: U256) -> u32 {
        e.storage().persistent().get(&Key::Trade(id)).unwrap_or(0)
    }

    /// Open a trade from the buyer's and the seller's funding proofs.
    ///
    /// Signals: trade, nullifier, change note, expiry, deadline, side, then
    /// four candidate notes.
    pub fn open(e: Env, bp: BytesN<256>, b: Vec<U256>, sp: BytesN<256>, s: Vec<U256>) {
        let trade = signal(&e, &b, 0);
        let expiry = amount(&e, &b, 3);
        let deadline = amount(&e, &b, 4);
        let same_trade = signal(&e, &s, 0) == trade
            && amount(&e, &s, 3) == expiry
            && amount(&e, &s, 4) == deadline;
        let both_sides = amount(&e, &b, 5) == 0 && amount(&e, &s, 5) == 1;
        ensure(&e, same_trade && both_sides, Error::TradeMismatch);

        let now = e.ledger().timestamp();
        ensure(
            &e,
            expiry.is_multiple_of(oracle::INTERVAL) && expiry <= now + MAX_TERM,
            Error::InvalidExpiry,
        );
        ensure(&e, now < deadline && deadline < expiry, Error::QuoteExpired);
        ensure(
            &e,
            Self::status(e.clone(), trade.clone()) == 0,
            Error::TradeExists,
        );

        verifier::check(&e, verifier::FUND, bp, &b);
        verifier::check(&e, verifier::FUND, sp, &s);
        for signals in [&b, &s] {
            vault::spend(&e, signals, 1, 6);
        }
        for signals in [&b, &s] {
            vault::issue(&e, signal(&e, signals, 2));
        }
        save(&e, Key::Trade(trade.clone()), OPEN);
        e.storage().instance().extend_ttl(TTL_THRESHOLD, TTL);
        TradeOpened { trade, expiry }.publish(&e);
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
    /// Signals: trade, buyer's payout note, seller's payout note, expiry,
    /// deadline. The contract adds all 25 prices itself, so the caller can
    /// neither choose a price nor reveal which market was traded.
    pub fn settle(e: Env, p: BytesN<256>, s: Vec<U256>) {
        ensure(&e, s.len() == SETTLEMENT_SIGNALS, Error::InvalidSignals);
        let trade = signal(&e, &s, 0);
        ensure(
            &e,
            Self::status(e.clone(), trade.clone()) == OPEN,
            Error::TradeNotOpen,
        );
        let expiry = amount(&e, &s, 3);
        ensure(&e, e.ledger().timestamp() >= expiry, Error::NotExpired);

        let mut signals = s.clone();
        signals.append(&oracle::batch(&e, expiry));
        verifier::check(&e, verifier::SETTLE, p, &signals);
        vault::issue(&e, signal(&e, &s, 1));
        vault::issue(&e, signal(&e, &s, 2));
        save(&e, Key::Trade(trade.clone()), SETTLED);
        TradeSettled { trade }.publish(&e);
    }

    /// Turn a private note back into a public balance.
    ///
    /// Signals: nullifier, value, four candidate notes, then the recipient's
    /// account key in two halves.
    pub fn withdraw(e: Env, to: Address, p: BytesN<256>, s: Vec<U256>) {
        verifier::check(&e, verifier::EXIT, p, &s);
        vault::withdraw(&e, to, &s);
    }
}
