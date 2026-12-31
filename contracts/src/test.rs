//! These run the real verifier on real proofs and move a real Stellar asset
//! contract's balance. Only the oracles are mocks.

extern crate std;

use crate::{
    error::Error,
    event::{PriceHeld, PriceRecorded, TradeClosed, TradeOpened, TradeSettled, TradeTransferred},
    fixture::{self, Proof},
    oracle::{Asset, RedstonePrice, ReflectorPrice, WINDOW},
    tree::{Tree, PAGE, PAIRS_PER_TREE, ROOTS},
    vault::TOKEN_UNITS,
    Config, Key, OptionMarket, OptionMarketClient, MAX_TERM,
};
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, EnvTestConfig, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, Env, InvokeError, String, Symbol, Vec, U256,
};
use std::fmt::Debug;

const EXPIRY: u64 = fixture::EXPIRY;
const DOLLAR: u64 = 1_000_000;
const FUNDS: u64 = 10_000 * DOLLAR;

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
    config: Config,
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
    /// A venue without notes, just before the deadline, and a funded user.
    fn empty() -> Self {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.cost_estimate().budget().reset_unlimited();
        env.mock_all_auths();
        env.ledger().set_timestamp(fixture::DEADLINE - 1);
        let issuer = Address::generate(&env);
        let config = Config {
            token: env.register_stellar_asset_contract_v2(issuer).address(),
            crypto_feed: env.register(Reflector, ()),
            fiat_feed: env.register(Reflector, ()),
            reference_feed: env.register(Redstone, ()),
        };
        let id = env.register(OptionMarket, (config.clone(),));
        let client = OptionMarketClient::new(&env, &id);
        let user = Address::generate(&env);
        StellarAssetClient::new(&env, &config.token)
            .mint(&user, &(i128::from(FUNDS) * TOKEN_UNITS));
        Self {
            env,
            client,
            config,
            user,
        }
    }

    /// A venue that holds the fixture notes.
    fn new() -> Self {
        let market = Self::empty();
        for note in &fixture::DEPOSITS {
            let issued = market.client.deposit(
                &market.user,
                &market.number(note.owner),
                &market.number(note.salt),
                &note.value,
            );
            assert_eq!(issued, market.number(note.note));
        }
        market
    }

    fn number(&self, hex: &str) -> U256 {
        number(&self.env, hex)
    }

    fn deposit_one(&self) {
        let one = U256::from_u32(&self.env, 1);
        self.client.deposit(&self.user, &one, &one, &DOLLAR);
    }

    fn change_tree(&self, change: impl Fn(&mut Tree)) {
        self.env.as_contract(&self.client.address, || {
            let store = self.env.storage().persistent();
            let mut tree: Tree = store.get(&Key::Tree).unwrap();
            change(&mut tree);
            store.set(&Key::Tree, &tree);
        });
    }

    /// A public balance in micro-dollars.
    fn dollars(&self, account: &Address) -> u64 {
        let balance = TokenClient::new(&self.env, &self.config.token).balance(account);
        assert_eq!(balance % TOKEN_UNITS, 0);
        (balance / TOKEN_UNITS) as u64
    }

    fn proof(&self, proof: &Proof) -> (BytesN<256>, Vec<U256>) {
        let mut signals = Vec::new(&self.env);
        for signal in proof.signals {
            signals.push_back(self.number(signal));
        }
        (BytesN::from_array(&self.env, &decode(proof.bytes)), signals)
    }

    fn open(&self) {
        let (bp, b) = self.proof(&fixture::BUYER);
        let (sp, s) = self.proof(&fixture::SELLER);
        self.client.open(&bp, &b, &sp, &s);
    }

    fn close(&self) -> Result<(), Error> {
        let (bp, b) = self.proof(&fixture::CLOSE_BUYER);
        let (sp, s) = self.proof(&fixture::CLOSE_SELLER);
        outcome(self.client.try_close(&bp, &b, &sp, &s))
    }

    fn hand_over(&self) -> Result<(), Error> {
        let (tp, t) = self.proof(&fixture::HANDOVER);
        let (pp, p) = self.proof(&fixture::PURCHASE);
        outcome(self.client.try_transfer(&tp, &t, &pp, &p))
    }

    fn settle(&self, proof: &Proof) -> Result<(), Error> {
        let (proof, signals) = self.proof(proof);
        outcome(self.client.try_settle(&proof, &signals))
    }

    fn status(&self, trade: &str) -> u32 {
        self.client.status(&self.number(trade))
    }

    /// Set Reflector's price for a crypto market at expiry.
    fn reflector(&self, ticker: &str, micros: u64, timestamp: u64) {
        ReflectorClient::new(&self.env, &self.config.crypto_feed).set(
            &Symbol::new(&self.env, ticker),
            &(i128::from(micros) * 100_000_000),
            &timestamp,
        );
    }

    fn redstone(&self, ticker: &str, micros: u64, timestamp: u64) {
        RedstoneClient::new(&self.env, &self.config.reference_feed).push(
            &String::from_str(&self.env, ticker),
            &micros,
            &timestamp,
        );
    }

    /// Record the prices the settlement fixtures were proved against.
    fn record_all(&self) {
        self.at(EXPIRY);
        for (index, ticker) in crate::oracle::TICKERS.iter().enumerate() {
            let price = if index == 0 { 55_000 } else { 1 } * DOLLAR;
            let feed = if index < 16 {
                &self.config.crypto_feed
            } else {
                &self.config.fiat_feed
            };
            ReflectorClient::new(&self.env, feed).set(
                &Symbol::new(&self.env, ticker),
                &(i128::from(price) * 100_000_000),
                &EXPIRY,
            );
        }
        self.client.sample(&EXPIRY, &0, &25);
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

type Outcome<T, E> = Result<Result<T, E>, Result<soroban_sdk::Error, InvokeError>>;

/// The contract's own error, so a test can name the reason it expects.
#[track_caller]
fn outcome<T: Debug, E: Debug>(result: Outcome<T, E>) -> Result<(), Error> {
    let Err(error) = result else { return Ok(()) };
    let error = error.expect("the contract stopped without a reason");
    Err(Error::try_from(error).expect("the error is not the contract's own"))
}

#[track_caller]
fn refused<T: Debug, E: Debug>(result: Outcome<T, E>, error: Error) {
    assert_eq!(outcome(result), Err(error));
}

fn altered(signals: &Vec<U256>, index: u32, value: U256) -> Vec<U256> {
    let mut copy = signals.clone();
    copy.set(index, value);
    copy
}

#[test]
fn a_trade_opens_settles_and_pays_out_real_dollars() {
    let market = Market::new();
    let Market {
        env, client, user, ..
    } = &market;
    let vault = &client.address;
    let deposited = 3000 * DOLLAR;
    assert_eq!(market.dollars(user), FUNDS - deposited);
    assert_eq!(market.dollars(vault), deposited);
    // The app computes the same root from the same notes.
    assert_eq!(client.tree(), (3, market.number(fixture::DEPOSITED_ROOT)));

    let trade = market.number(fixture::TRADE);
    market.open();
    assert!(market.emitted(TradeOpened {
        trade: trade.clone(),
        expiry: EXPIRY,
    }));
    assert_eq!(client.status(&trade), 1);
    let spent = [&fixture::BUYER, &fixture::SELLER]
        .into_iter()
        .flat_map(|side| market.proof(side).1.slice(1..3));
    assert!(client.nullifiers(&0).iter().eq(spent));

    market.record_all();
    let (proof, signals) = market.proof(&fixture::SETTLEMENT);
    client.settle(&proof, &signals);
    assert!(market.emitted(TradeSettled {
        trade: trade.clone(),
    }));
    assert_eq!(client.status(&trade), 2);
    // Nothing has left the vault, and nobody can settle again.
    assert_eq!(market.dollars(vault), deposited);
    refused(client.try_settle(&proof, &signals), Error::TradeNotOpen);

    let recipient = Address::from_str(env, fixture::RECIPIENT);
    let (proof, signals) = market.proof(&fixture::WITHDRAWAL);
    client.spend(&recipient, &proof, &signals);
    assert_eq!(market.dollars(&recipient), fixture::WITHDRAWN);
    assert_eq!(market.dollars(vault), deposited - fixture::WITHDRAWN);
    assert!(client.spent(&signals.get(0).unwrap()));
    refused(
        client.try_spend(&recipient, &proof, &signals),
        Error::NoteSpent,
    );
}

#[test]
fn a_trade_refunds_when_no_price_arrives() {
    let market = Market::new();
    market.open();
    market.at(EXPIRY + WINDOW - 1);
    market.client.sample(&EXPIRY, &0, &25);
    assert_eq!(market.settle(&fixture::REFUND), Err(Error::InvalidProof));
    market.at(EXPIRY + WINDOW);
    market.client.sample(&EXPIRY, &0, &25);
    assert_eq!(market.settle(&fixture::REFUND), Ok(()));
    assert_eq!(market.status(fixture::TRADE), 2);
}

#[test]
fn both_traders_can_close_early() {
    let market = Market::new();
    assert_eq!(market.close(), Err(Error::TradeNotOpen));
    market.open();
    assert_eq!(market.close(), Ok(()));
    let trade = market.number(fixture::TRADE);
    assert!(market.emitted(TradeClosed { trade }));
    assert_eq!(market.status(fixture::TRADE), 3);

    // The trade is over. It can't be closed, sold or settled any more.
    assert_eq!(market.close(), Err(Error::TradeNotOpen));
    assert_eq!(market.hand_over(), Err(Error::TradeNotOpen));
    market.record_all();
    assert_eq!(
        market.settle(&fixture::SETTLEMENT),
        Err(Error::TradeNotOpen)
    );
}

#[test]
fn closing_needs_both_traders_the_same_payout_and_a_standing_offer() {
    let market = Market::new();
    market.open();
    let client = &market.client;
    let (bp, b) = market.proof(&fixture::CLOSE_BUYER);
    let (sp, s) = market.proof(&fixture::CLOSE_SELLER);
    let one = U256::from_u32(&market.env, 1);
    refused(client.try_close(&bp, &b, &bp, &b), Error::TradeMismatch);
    refused(client.try_close(&sp, &s, &bp, &b), Error::TradeMismatch);
    // One trader cannot stand in for the other by changing the side.
    let posing = altered(&b, 3, one.clone());
    refused(client.try_close(&bp, &b, &bp, &posing), Error::InvalidProof);
    for index in [0, 1, 2, 4] {
        let changed = altered(&b, index, one.clone());
        refused(
            client.try_close(&bp, &changed, &sp, &s),
            Error::TradeMismatch,
        );
    }
    // Both proofs commit to the payouts, even if both copies are changed.
    let (more, less) = (altered(&b, 1, one.clone()), altered(&s, 1, one));
    refused(
        client.try_close(&bp, &more, &sp, &less),
        Error::InvalidProof,
    );
    market.at(fixture::UNTIL);
    assert_eq!(market.close(), Err(Error::QuoteExpired));
}

#[test]
fn a_position_can_be_sold_and_then_settles_for_the_new_holder() {
    let market = Market::new();
    assert_eq!(market.hand_over(), Err(Error::TradeNotOpen));
    market.open();
    assert_eq!(market.hand_over(), Ok(()));
    let (trade, next) = (
        market.number(fixture::TRADE),
        market.number(fixture::NEXT_TRADE),
    );
    let (_, signals) = market.proof(&fixture::HANDOVER);
    let holder = signals.get(2).unwrap();
    assert!(market.emitted(TradeTransferred {
        trade: trade.clone(),
        next,
        holder: holder.clone(),
    }));
    assert_eq!(market.status(fixture::TRADE), 4);
    assert_eq!(market.status(fixture::NEXT_TRADE), 1);
    // The other trader finds the new holder here.
    assert_eq!(market.client.holder(&trade), Some(holder));
    let (_, payment) = market.proof(&fixture::PURCHASE);
    let leaves = market.client.leaves(&0);
    assert_eq!(leaves.last(), payment.get(3));
    assert_eq!(leaves.get(leaves.len() - 2), payment.get(2));

    // The former holder has nothing left to sell, close or settle.
    assert_eq!(market.hand_over(), Err(Error::TradeNotOpen));
    assert_eq!(market.close(), Err(Error::TradeNotOpen));
    market.record_all();
    assert_eq!(
        market.settle(&fixture::SETTLEMENT),
        Err(Error::TradeNotOpen)
    );
    assert_eq!(market.settle(&fixture::NEXT_SETTLEMENT), Ok(()));
}

#[test]
fn a_sale_must_pay_what_was_agreed_for_this_position() {
    let market = Market::new();
    market.open();
    let client = &market.client;
    let (tp, t) = market.proof(&fixture::HANDOVER);
    let (pp, p) = market.proof(&fixture::PURCHASE);
    let one = U256::from_u32(&market.env, 1);
    // Another payment note, a public payout, or another sale's payment.
    for index in [2, 5, 6, 7] {
        let changed = altered(&p, index, one.clone());
        refused(
            client.try_transfer(&tp, &t, &pp, &changed),
            Error::TradeMismatch,
        );
    }
    let another_holder = altered(&t, 2, one.clone());
    refused(
        client.try_transfer(&tp, &another_holder, &pp, &p),
        Error::InvalidProof,
    );
    let another_trade = altered(&t, 1, one.clone());
    refused(
        client.try_transfer(&tp, &another_trade, &pp, &p),
        Error::TradeMismatch,
    );
    let more_change = altered(&p, 3, one);
    refused(
        client.try_transfer(&tp, &t, &pp, &more_change),
        Error::InvalidProof,
    );
    // The seller cannot take the payment out as a withdrawal.
    for account in [&market.user, &client.address] {
        refused(client.try_spend(account, &pp, &p), Error::WrongRecipient);
    }
    market.at(fixture::UNTIL);
    assert_eq!(market.hand_over(), Err(Error::QuoteExpired));
}

#[test]
fn opening_rejects_replays_and_mismatched_or_altered_proofs() {
    let market = Market::new();
    let Market { env, client, .. } = &market;
    let (bp, b) = market.proof(&fixture::BUYER);
    let (sp, s) = market.proof(&fixture::SELLER);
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
    let minted = altered(&b, 3, small(9));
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
    for index in [1, 2] {
        let alias = altered(&b, index, b.get(index).unwrap().add(&order));
        refused(client.try_open(&bp, &alias, &sp, &s), Error::InvalidSignals);
    }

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
fn a_proof_needs_a_root_the_vault_has_published() {
    let market = Market::new();
    let empty = Market::empty();
    let (bp, b) = empty.proof(&fixture::BUYER);
    let (sp, s) = empty.proof(&fixture::SELLER);
    refused(empty.client.try_open(&bp, &b, &sp, &s), Error::UnknownRoot);
    // An older root still works after other people's deposits.
    for _ in 0..ROOTS - 1 {
        market.deposit_one();
    }
    market.open();
}

#[test]
fn a_root_expires_after_enough_newer_ones() {
    let market = Market::new();
    for _ in 0..ROOTS {
        market.deposit_one();
    }
    let (bp, b) = market.proof(&fixture::BUYER);
    let (sp, s) = market.proof(&fixture::SELLER);
    refused(market.client.try_open(&bp, &b, &sp, &s), Error::UnknownRoot);
}

#[test]
fn a_full_tree_stays_spendable_and_a_new_one_starts() {
    let market = Market::empty();
    market.deposit_one();
    let (_, first_root) = market.client.tree();
    market.change_tree(|tree| tree.pairs = PAIRS_PER_TREE - 1);
    market.deposit_one();
    let (_, last_root) = market.client.tree();
    assert_ne!(last_root, first_root);
    // The next pair starts from nothing, as if the vault were new.
    market.deposit_one();
    assert_eq!(
        market.client.tree(),
        (PAIRS_PER_TREE + 1, first_root.clone())
    );
    market.env.as_contract(&market.client.address, || {
        let kept = |root: &U256| {
            let key = Key::Root(root.clone());
            market.env.storage().persistent().has(&key)
        };
        assert!(kept(&last_root));
        assert!(!kept(&first_root));
    });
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
            market.client.try_spend(thief, &proof, &signals),
            Error::WrongRecipient,
        );
    }
    // A larger amount is another statement, which the proof does not support.
    let more = altered(&signals, 5, U256::from_u32(&market.env, u32::MAX));
    refused(
        market.client.try_spend(&named, &proof, &more),
        Error::InvalidProof,
    );
    // The proof is valid, but the payout does not exist until settlement.
    refused(
        market.client.try_spend(&named, &proof, &signals),
        Error::UnknownRoot,
    );
}

#[test]
fn deposits_take_exactly_their_value() {
    let market = Market::empty();
    let Market {
        env, client, user, ..
    } = &market;
    let owner = U256::from_u32(env, 1);
    let deposit = |value: u64| client.try_deposit(user, &owner, &owner, &value);
    refused(deposit(0), Error::InvalidAmount);
    refused(deposit(1 << 60), Error::InvalidAmount);
    refused(deposit(FUNDS + 1), Error::PaymentFailed);
    assert_eq!(client.tree().0, 0);
    deposit(DOLLAR).unwrap().unwrap();
    assert_eq!(market.dollars(user), FUNDS - DOLLAR);
    assert_eq!(market.dollars(&client.address), DOLLAR);
    let huge = U256::from_be_bytes(env, &soroban_sdk::Bytes::from_array(env, &[255; 32]));
    refused(
        client.try_deposit(user, &huge, &owner, &DOLLAR),
        Error::InvalidSignals,
    );
}

#[test]
fn only_the_owner_can_deposit() {
    let market = Market::empty();
    market.env.set_auths(&[]);
    let one = U256::from_u32(&market.env, 1);
    assert!(market
        .client
        .try_deposit(&market.user, &one, &one, &DOLLAR)
        .is_err());
}

#[test]
fn wallets_can_download_every_note() {
    let market = Market::empty();
    let one = U256::from_u32(&market.env, 1);
    let total = PAGE / 2 + 3;
    let mut issued = std::vec::Vec::new();
    for salt in 0..total {
        let salt = U256::from_u32(&market.env, salt);
        issued.push(market.client.deposit(&market.user, &one, &salt, &DOLLAR));
    }
    assert_eq!(market.client.tree().0, total);
    let stored = [0, 1, 2]
        .iter()
        .flat_map(|page| market.client.leaves(page))
        .step_by(2);
    assert!(stored.eq(issued));
}

#[test]
fn sampling_rejects_future_unaligned_and_unknown_requests() {
    let market = Market::empty();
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
    let market = Market::empty();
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
    ReflectorClient::new(&market.env, &market.config.crypto_feed).set(
        &symbol_short!("BTC"),
        &-1,
        &EXPIRY,
    );
    market.client.sample(&EXPIRY, &0, &1);
    assert_eq!(market.btc(), u64::MAX);
}

#[test]
fn a_recorded_price_is_final() {
    let market = Market::empty();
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
        let market = Market::empty();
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
        let market = Market::empty();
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
    let market = Market::empty();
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
    let market = Market::empty();
    market.at(EXPIRY);
    market.reflector("BTC", 55_000 * DOLLAR, EXPIRY);
    market.redstone("BTC", 10_000 * DOLLAR, EXPIRY - WINDOW - 1);
    market.client.sample(&EXPIRY, &0, &1);
    assert_eq!(market.btc(), 55_000 * DOLLAR);
}

#[test]
fn markets_without_a_second_feed_use_reflector() {
    let market = Market::empty();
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
