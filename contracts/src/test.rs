//! These run the real verifier on real proofs. Only the two oracles are mocks,
//! registered at the addresses the contract calls.

extern crate std;

use crate::{
    error::Error,
    event::{PriceHeld, PriceRecorded, TradeOpened, TradeSettled},
    fixture::{self, Proof},
    oracle::{Asset, RedstonePrice, ReflectorPrice},
    oracle::{REDSTONE, REFLECTOR_CRYPTO, REFLECTOR_FIAT, WINDOW},
    OptionMarket, OptionMarketClient, FAUCET_AMOUNT, MAX_TERM,
};
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, EnvTestConfig, Events as _, Ledger as _},
    Address, BytesN, Env, InvokeError, String, Symbol, Vec, U256,
};
use std::fmt::Debug;

const EXPIRY: u64 = fixture::EXPIRY;
const DOLLAR: u64 = 1_000_000;

#[contract]
struct Reflector;
#[contractimpl]
impl Reflector {
    pub fn set(e: Env, asset: Symbol, price: i128, timestamp: u64) {
        let entry = ReflectorPrice { price, timestamp };
        e.storage().persistent().set(&asset, &entry);
    }
    pub fn price(e: Env, asset: Asset, _timestamp: u64) -> Option<ReflectorPrice> {
        let Asset::Other(symbol) = asset else {
            return None;
        };
        e.storage().persistent().get(&symbol)
    }
}

#[contract]
struct Redstone;
#[contractimpl]
impl Redstone {
    pub fn push(e: Env, feed: String, micros: u64, timestamp: u64) {
        let mut history: Vec<RedstonePrice> =
            e.storage().persistent().get(&feed).unwrap_or(Vec::new(&e));
        history.push_front(RedstonePrice {
            package_timestamp: timestamp * 1000,
            price: U256::from_u128(&e, u128::from(micros) * 100),
            write_timestamp: timestamp * 1000 + 500,
        });
        e.storage().persistent().set(&feed, &history);
    }
    /// The real feed fails when it has never published an asset.
    pub fn read_price_history(e: Env, feed_id: String, limit: u32) -> Vec<RedstonePrice> {
        let history: Vec<RedstonePrice> = e.storage().persistent().get(&feed_id).unwrap();
        history.slice(..limit.min(history.len()))
    }
}

struct Market {
    env: Env,
    client: OptionMarketClient<'static>,
    user: Address,
}

fn number(env: &Env, hex: &str) -> U256 {
    U256::from_be_bytes(env, &BytesN::<32>::from_array(env, &decode(hex)).into())
}

fn decode<const N: usize>(hex: &str) -> [u8; N] {
    assert_eq!(hex.len(), N * 2);
    core::array::from_fn(|i| u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).unwrap())
}

impl Market {
    /// A venue with both fixture notes deposited, just before the deadline.
    fn new() -> Self {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.cost_estimate().budget().reset_unlimited();
        env.mock_all_auths();
        env.ledger().set_timestamp(fixture::DEADLINE - 1);
        for feed in [REFLECTOR_CRYPTO, REFLECTOR_FIAT] {
            env.register_at(&Address::from_str(&env, feed), Reflector, ());
        }
        env.register_at(&Address::from_str(&env, REDSTONE), Redstone, ());
        let id = env.register(OptionMarket, ());
        let client = OptionMarketClient::new(&env, &id);
        let user = Address::generate(&env);
        client.faucet(&user);
        let market = Self { env, client, user };
        for index in 0..fixture::DEPOSITS.len() {
            market.deposit(index);
        }
        market
    }

    fn deposit(&self, index: usize) -> U256 {
        let note = &fixture::DEPOSITS[index];
        self.client.deposit(
            &self.user,
            &number(&self.env, note.owner),
            &number(&self.env, note.salt),
            &note.value,
        )
    }

    fn proof(&self, proof: &Proof) -> (BytesN<256>, Vec<U256>) {
        let mut signals = Vec::new(&self.env);
        for signal in proof.signals {
            signals.push_back(number(&self.env, signal));
        }
        (BytesN::from_array(&self.env, &decode(proof.bytes)), signals)
    }

    fn open(&self) {
        let (bp, b) = self.proof(&fixture::BUYER);
        let (sp, s) = self.proof(&fixture::SELLER);
        self.client.open(&bp, &b, &sp, &s);
    }

    /// Set Reflector's price for a crypto market at expiry.
    fn reflector(&self, ticker: &str, micros: u64, timestamp: u64) {
        ReflectorClient::new(&self.env, &Address::from_str(&self.env, REFLECTOR_CRYPTO)).set(
            &Symbol::new(&self.env, ticker),
            &(i128::from(micros) * 100_000_000),
            &timestamp,
        );
    }

    fn redstone(&self, ticker: &str, micros: u64, timestamp: u64) {
        RedstoneClient::new(&self.env, &Address::from_str(&self.env, REDSTONE)).push(
            &String::from_str(&self.env, ticker),
            &micros,
            &timestamp,
        );
    }

    /// The prices the settlement fixture was proved against.
    fn publish_all(&self) {
        for (index, ticker) in crate::oracle::TICKERS.iter().enumerate() {
            let price = if index == 0 { 55_000 } else { 1 } * DOLLAR;
            let feed = if index < 16 {
                REFLECTOR_CRYPTO
            } else {
                REFLECTOR_FIAT
            };
            ReflectorClient::new(&self.env, &Address::from_str(&self.env, feed)).set(
                &Symbol::new(&self.env, ticker),
                &(i128::from(price) * 100_000_000),
                &EXPIRY,
            );
        }
    }

    fn at(&self, timestamp: u64) -> &Self {
        self.env.ledger().set_timestamp(timestamp);
        self
    }

    /// The recorded BTC price, or `u64::MAX` while it is pending.
    fn btc(&self) -> u64 {
        let price = self.client.batch(&EXPIRY).get(0).unwrap();
        price.to_u128().unwrap() as u64
    }

    fn emitted(&self, event: impl soroban_sdk::Event) -> bool {
        self.env.events().all() == [event.to_xdr(&self.env, &self.client.address)]
    }
}

#[track_caller]
fn refused<T: Debug, E: Debug>(
    result: Result<Result<T, E>, Result<soroban_sdk::Error, InvokeError>>,
    error: Error,
) {
    assert_eq!(result.unwrap_err().unwrap(), error.into());
}

#[test]
fn a_trade_opens_settles_and_pays_out_exactly_what_it_took_in() {
    let market = Market::new();
    let Market { env, client, user } = &market;
    for (note, issued) in fixture::DEPOSITS.iter().zip(client.recent()) {
        assert_eq!(issued, number(env, note.note));
        assert!(client.note(&issued, &number(env, note.nullifier)));
    }
    assert_eq!(client.balance(user), FAUCET_AMOUNT - 2000 * DOLLAR);

    let trade = number(env, fixture::TRADE);
    market.open();
    assert!(market.emitted(TradeOpened {
        trade: trade.clone(),
        expiry: EXPIRY,
    }));
    assert_eq!(client.status(&trade), 1);
    for note in &fixture::DEPOSITS {
        assert!(!client.note(&number(env, note.note), &number(env, note.nullifier)));
    }

    market.at(EXPIRY).publish_all();
    client.sample(&EXPIRY, &0, &25);
    let (proof, signals) = market.proof(&fixture::SETTLEMENT);
    client.settle(&proof, &signals);
    assert!(market.emitted(TradeSettled {
        trade: trade.clone(),
    }));
    assert_eq!(client.status(&trade), 2);

    let recipient = Address::from_str(env, fixture::RECIPIENT);
    let (proof, signals) = market.proof(&fixture::WITHDRAWAL);
    client.withdraw(&recipient, &proof, &signals);
    assert_eq!(fixture::PAYOUT, 50 * DOLLAR);
    assert_eq!(client.balance(&recipient), fixture::PAYOUT);
    refused(
        client.try_withdraw(&recipient, &proof, &signals),
        Error::NoteSpent,
    );
}

#[test]
fn a_trade_refunds_when_no_price_arrives() {
    let market = Market::new();
    market.open();
    market.at(EXPIRY + WINDOW - 1);
    market.client.sample(&EXPIRY, &0, &25);
    let (proof, signals) = market.proof(&fixture::REFUND);
    refused(
        market.client.try_settle(&proof, &signals),
        Error::InvalidProof,
    );
    market.at(EXPIRY + WINDOW);
    market.client.sample(&EXPIRY, &0, &25);
    market.client.settle(&proof, &signals);
    assert_eq!(
        market.client.status(&number(&market.env, fixture::TRADE)),
        2
    );
}

#[test]
fn opening_rejects_replays_and_mismatched_or_altered_proofs() {
    let market = Market::new();
    let Market { env, client, .. } = &market;
    let (bp, b) = market.proof(&fixture::BUYER);
    let (sp, s) = market.proof(&fixture::SELLER);
    let altered = |signals: &Vec<U256>, index: u32, value: U256| {
        let mut copy = signals.clone();
        copy.set(index, value);
        copy
    };
    let small = |value: u32| U256::from_u32(env, value);

    refused(client.try_open(&sp, &s, &bp, &b), Error::TradeMismatch);
    refused(client.try_open(&bp, &b, &bp, &b), Error::TradeMismatch);
    let other = altered(&s, 0, small(9));
    refused(client.try_open(&bp, &b, &sp, &other), Error::TradeMismatch);
    refused(
        client.try_open(&bp, &Vec::new(env), &sp, &s),
        Error::InvalidSignals,
    );

    // A different change note would let the buyer mint money.
    let minted = altered(&b, 2, small(9));
    refused(client.try_open(&bp, &minted, &sp, &s), Error::InvalidProof);
    refused(client.try_open(&sp, &b, &sp, &s), Error::InvalidProof);
    let mut extra = b.clone();
    extra.push_back(small(0));
    refused(client.try_open(&bp, &extra, &sp, &s), Error::InvalidSignals);

    // Adding the field order gives the same number to the proof, but would
    // look like an unused nullifier to the contract.
    let order = number(
        env,
        "30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001",
    );
    let alias = altered(&b, 1, b.get(1).unwrap().add(&order));
    refused(client.try_open(&bp, &alias, &sp, &s), Error::InvalidSignals);

    client.open(&bp, &b, &sp, &s);
    refused(client.try_open(&bp, &b, &sp, &s), Error::TradeExists);
}

#[test]
fn opening_enforces_the_deadline_and_the_longest_term() {
    let market = Market::new();
    let (bp, b) = market.proof(&fixture::BUYER);
    let (sp, s) = market.proof(&fixture::SELLER);
    let open = |time: u64| market.at(time).client.try_open(&bp, &b, &sp, &s);
    refused(open(fixture::DEADLINE), Error::QuoteExpired);
    refused(open(EXPIRY - MAX_TERM - 1), Error::InvalidExpiry);
    open(EXPIRY - MAX_TERM).unwrap().unwrap();
}

#[test]
fn a_proof_cannot_name_a_note_the_vault_never_issued() {
    let market = Market::new();
    let empty = OptionMarketClient::new(&market.env, &market.env.register(OptionMarket, ()));
    let (bp, b) = market.proof(&fixture::BUYER);
    let (sp, s) = market.proof(&fixture::SELLER);
    refused(empty.try_open(&bp, &b, &sp, &s), Error::UnknownNote);
}

#[test]
fn settlement_waits_for_expiry_and_accepts_only_recorded_prices() {
    let market = Market::new();
    let client = &market.client;
    let (proof, signals) = market.proof(&fixture::SETTLEMENT);
    let settle = || client.try_settle(&proof, &signals);
    refused(settle(), Error::TradeNotOpen);
    market.open();
    market.at(EXPIRY - 1);
    refused(settle(), Error::NotExpired);

    market.at(EXPIRY).publish_all();
    refused(settle(), Error::InvalidProof);
    client.sample(&EXPIRY, &0, &25);
    let (refund, refund_signals) = market.proof(&fixture::REFUND);
    refused(
        client.try_settle(&refund, &refund_signals),
        Error::InvalidProof,
    );
    settle().unwrap().unwrap();
    refused(settle(), Error::TradeNotOpen);
}

#[test]
fn a_withdrawal_pays_only_the_account_named_in_its_proof() {
    let market = Market::new();
    let (proof, signals) = market.proof(&fixture::WITHDRAWAL);
    let named = Address::from_str(&market.env, fixture::RECIPIENT);
    let other = Address::from_str(
        &market.env,
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );
    for thief in [&other, &market.user] {
        refused(
            market.client.try_withdraw(thief, &proof, &signals),
            Error::WrongRecipient,
        );
    }
    // The proof is valid, but the payout does not exist until settlement.
    refused(
        market.client.try_withdraw(&named, &proof, &signals),
        Error::UnknownNote,
    );
}

#[test]
fn deposits_need_a_funded_balance_and_a_new_salt() {
    let market = Market::new();
    let Market { env, client, user } = &market;
    let owner = U256::from_u32(env, 1);
    let deposit = |salt: U256, value: u64| client.try_deposit(user, &owner, &salt, &value);
    let salt = || U256::from_u32(env, 2);
    refused(deposit(salt(), 0), Error::InvalidAmount);
    refused(deposit(salt(), 1 << 60), Error::InvalidAmount);
    refused(deposit(salt(), FAUCET_AMOUNT), Error::InsufficientBalance);
    let payout_salt = U256::from_u128(env, u128::MAX).add(&U256::from_u32(env, 1));
    refused(deposit(payout_salt, DOLLAR), Error::InvalidSignals);
    let before = client.balance(user);
    deposit(salt(), DOLLAR).unwrap().unwrap();
    refused(deposit(salt(), DOLLAR), Error::NoteExists);
    assert_eq!(client.balance(user), before - DOLLAR);
}

#[test]
fn only_the_owner_can_deposit_or_claim() {
    let market = Market::new();
    market.env.set_auths(&[]);
    let one = U256::from_u32(&market.env, 1);
    assert!(market.client.try_faucet(&market.user).is_err());
    assert!(market
        .client
        .try_deposit(&market.user, &one, &one, &DOLLAR)
        .is_err());
}

#[test]
fn wallets_see_the_latest_32_notes() {
    let market = Market::new();
    let one = U256::from_u32(&market.env, 1);
    let mut last = one.clone();
    for salt in 0..40 {
        let salt = U256::from_u32(&market.env, salt);
        last = market.client.deposit(&market.user, &one, &salt, &DOLLAR);
    }
    let recent = market.client.recent();
    assert_eq!(recent.len(), 32);
    assert_eq!(recent.last().unwrap(), last);
}

#[test]
fn sampling_rejects_future_unaligned_and_unknown_requests() {
    let market = Market::new();
    let client = &market.client;
    market.at(EXPIRY - 1);
    refused(client.try_sample(&EXPIRY, &0, &1), Error::NotExpired);
    market.at(EXPIRY + 1);
    refused(
        client.try_sample(&(EXPIRY + 1), &0, &1),
        Error::InvalidExpiry,
    );
    for (start, end) in [(0, 0), (2, 1), (0, 26), (25, 26)] {
        refused(
            client.try_sample(&EXPIRY, &start, &end),
            Error::InvalidMarketRange,
        );
    }
}

#[test]
fn only_a_positive_price_at_the_exact_expiry_counts() {
    let market = Market::new();
    market.at(EXPIRY);
    for (price, timestamp) in [
        (55_000 * DOLLAR, EXPIRY - 300),
        (55_000 * DOLLAR, EXPIRY + 300),
        (0, EXPIRY),
        (1 << 60, EXPIRY),
    ] {
        market.reflector("BTC", price, timestamp);
        market.client.sample(&EXPIRY, &0, &1);
        assert_eq!(market.btc(), u64::MAX);
    }
    ReflectorClient::new(
        &market.env,
        &Address::from_str(&market.env, REFLECTOR_CRYPTO),
    )
    .set(&symbol_short!("BTC"), &-1, &EXPIRY);
    market.client.sample(&EXPIRY, &0, &1);
    assert_eq!(market.btc(), u64::MAX);
}

#[test]
fn a_recorded_price_is_final() {
    let market = Market::new();
    market.at(EXPIRY);
    market.reflector("BTC", 55_000 * DOLLAR, EXPIRY);
    market.client.sample(&EXPIRY, &0, &1);
    assert!(market.emitted(PriceRecorded {
        expiry: EXPIRY,
        market: 0,
        price: 55_000 * DOLLAR,
        sources: 1,
    }));
    market.reflector("BTC", 99_000 * DOLLAR, EXPIRY);
    market.redstone("BTC", 99_000 * DOLLAR, EXPIRY);
    market.at(EXPIRY + WINDOW);
    market.client.sample(&EXPIRY, &0, &1);
    assert_eq!(market.btc(), 55_000 * DOLLAR);
}

#[test]
fn redstone_confirms_a_price_within_five_percent() {
    for reference in [55_000, 52_381, 57_894] {
        let market = Market::new();
        market.at(EXPIRY);
        market.reflector("BTC", 55_000 * DOLLAR, EXPIRY);
        market.redstone("BTC", reference * DOLLAR, EXPIRY - 3000);
        market.client.sample(&EXPIRY, &0, &1);
        assert!(market.emitted(PriceRecorded {
            expiry: EXPIRY,
            market: 0,
            price: 55_000 * DOLLAR,
            sources: 2,
        }));
    }
}

#[test]
fn a_disputed_price_waits_for_agreement_and_then_records_reflector() {
    for reference in [52_380, 57_895] {
        let market = Market::new();
        market.at(EXPIRY);
        market.reflector("BTC", 55_000 * DOLLAR, EXPIRY);
        market.redstone("BTC", reference * DOLLAR, EXPIRY - 3000);
        market.client.sample(&EXPIRY, &0, &1);
        assert!(market.emitted(PriceHeld {
            expiry: EXPIRY,
            market: 0,
            reflector: 55_000 * DOLLAR,
            redstone: reference * DOLLAR,
        }));
        assert_eq!(market.btc(), u64::MAX);

        // A closer observation settles the dispute.
        market.at(EXPIRY + 900);
        market.redstone("BTC", 54_000 * DOLLAR, EXPIRY + 600);
        market.client.sample(&EXPIRY, &0, &1);
        assert_eq!(market.btc(), 55_000 * DOLLAR);
    }
}

#[test]
fn a_lasting_dispute_refunds_instead_of_paying_a_doubtful_price() {
    let market = Market::new();
    market.reflector("BTC", 55_000 * DOLLAR, EXPIRY);
    market.redstone("BTC", 48_000 * DOLLAR, EXPIRY + 60);
    market.at(EXPIRY + WINDOW - 1);
    market.client.sample(&EXPIRY, &0, &1);
    assert_eq!(market.btc(), u64::MAX);
    market.at(EXPIRY + WINDOW);
    market.client.sample(&EXPIRY, &0, &1);
    assert_eq!(market.btc(), 0);
}

#[test]
fn old_redstone_prices_are_ignored() {
    let market = Market::new();
    market.at(EXPIRY);
    market.reflector("BTC", 55_000 * DOLLAR, EXPIRY);
    market.redstone("BTC", 10_000 * DOLLAR, EXPIRY - WINDOW - 1);
    market.client.sample(&EXPIRY, &0, &1);
    assert_eq!(market.btc(), 55_000 * DOLLAR);
}

#[test]
fn markets_without_a_second_feed_use_reflector() {
    let market = Market::new();
    market.at(EXPIRY);
    market.reflector("SOL", 100 * DOLLAR, EXPIRY);
    market.redstone("SOL", DOLLAR, EXPIRY);
    market.client.sample(&EXPIRY, &3, &4);
    assert!(market.emitted(PriceRecorded {
        expiry: EXPIRY,
        market: 3,
        price: 100 * DOLLAR,
        sources: 1,
    }));
}
