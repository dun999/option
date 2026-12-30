//! Prices at expiry. Reflector supplies the price that settles a trade.
//! RedStone can only veto it: a disagreement holds the price back, and trades
//! refund if the two still disagree when the observation window closes.

use crate::{
    error::{ensure, Error},
    event::{PriceHeld, PriceRecorded},
    num, save, Key,
};
use soroban_sdk::{
    contracttype, symbol_short, vec, Address, Env, Error as HostError, IntoVal, String, Symbol,
    Vec, U256,
};

/// The order is part of the settlement circuit. Keep in sync with
/// `tickers` in `src/protocol.ts`.
pub const TICKERS: [&str; 25] = [
    "BTC", "ETH", "XLM", "SOL", "XRP", "ADA", "AVAX", "DOT", "LINK", "ATOM", "UNI", "DAI", "USDC",
    "USDT", "EURC", "MATIC", "EUR", "GBP", "CHF", "CAD", "MXN", "ARS", "BRL", "THB", "XAU",
];
const MARKETS: u32 = TICKERS.len() as u32;
const FIAT_START: u32 = 16;
/// RedStone publishes BTC, ETH and XLM on Testnet. The rest rely on Reflector.
const CROSS_CHECKED: u32 = 3;

pub const REFLECTOR_CRYPTO: &str = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
pub const REFLECTOR_FIAT: &str = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
pub const REDSTONE: &str = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3";

pub const INTERVAL: u64 = 300;
/// How long a missing or disputed price may still arrive. Afterwards it is
/// recorded as zero, which refunds both traders.
pub const WINDOW: u64 = 7200;
/// The circuits accept prices below 2^60 micro-dollars.
const PRICE_LIMIT: u128 = 1 << 60;
/// Reflector uses 14 decimals and RedStone 8. The contract stores 6.
const REFLECTOR_SCALE: u128 = 100_000_000;
const REDSTONE_SCALE: u128 = 100;
/// RedStone can be up to `WINDOW` older or newer than expiry, so the limit has
/// to allow for ordinary market moves as well as differences between sources.
const MAX_DEVIATION_PERCENT: u128 = 5;
const HISTORY: u32 = 10;

#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
pub struct ReflectorPrice {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct RedstonePrice {
    /// When the price was observed, in milliseconds.
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

fn micro_dollars(price: u128, scale: u128) -> Option<u64> {
    let value = price / scale;
    (value > 0 && value < PRICE_LIMIT).then_some(value as u64)
}

/// Reflector's price at exactly `expiry`, never a neighbouring one.
fn reflector(e: &Env, market: u32, expiry: u64) -> Option<u64> {
    let feed = if market < FIAT_START {
        REFLECTOR_CRYPTO
    } else {
        REFLECTOR_FIAT
    };
    let asset = Asset::Other(Symbol::new(e, TICKERS[market as usize]));
    let result = e.try_invoke_contract::<Option<ReflectorPrice>, HostError>(
        &Address::from_str(e, feed),
        &symbol_short!("price"),
        vec![e, asset.into_val(e), expiry.into_val(e)],
    );
    let Ok(Ok(Some(observed))) = result else {
        return None;
    };
    if observed.timestamp != expiry {
        return None;
    }
    micro_dollars(u128::try_from(observed.price).ok()?, REFLECTOR_SCALE)
}

/// RedStone's observation closest to `expiry`. It publishes on Testnet about
/// once an hour, so an exact match is not available.
fn redstone(e: &Env, market: u32, expiry: u64) -> Option<u64> {
    if market >= CROSS_CHECKED {
        return None;
    }
    let result = e.try_invoke_contract::<Vec<RedstonePrice>, HostError>(
        &Address::from_str(e, REDSTONE),
        &Symbol::new(e, "read_price_history"),
        vec![
            e,
            String::from_str(e, TICKERS[market as usize]).into_val(e),
            HISTORY.into_val(e),
        ],
    );
    let Ok(Ok(history)) = result else {
        return None;
    };
    let distance = |entry: &RedstonePrice| (entry.package_timestamp / 1000).abs_diff(expiry);
    history
        .iter()
        .filter(|entry| distance(entry) <= WINDOW)
        .min_by_key(distance)
        .and_then(|entry| micro_dollars(entry.price.to_u128()?, REDSTONE_SCALE))
}

fn agree(price: u64, reference: u64) -> bool {
    u128::from(price.abs_diff(reference)) * 100 <= u128::from(reference) * MAX_DEVIATION_PERCENT
}

/// Record prices for markets `start..end`. Anyone may call this. A recorded
/// price is final, and calling early, late or repeatedly cannot change it.
pub fn sample(e: &Env, expiry: u64, start: u32, end: u32) {
    let now = e.ledger().timestamp();
    ensure(e, expiry.is_multiple_of(INTERVAL), Error::InvalidExpiry);
    ensure(e, now >= expiry, Error::NotExpired);
    ensure(e, start < end && end <= MARKETS, Error::InvalidMarketRange);
    let window_closed = now - expiry >= WINDOW;

    for market in start..end {
        let key = Key::Price(expiry, market);
        if e.storage().persistent().has(&key) {
            continue;
        }
        let accepted =
            reflector(e, market, expiry).and_then(|price| match redstone(e, market, expiry) {
                Some(reference) if agree(price, reference) => Some((price, 2)),
                Some(reference) => {
                    PriceHeld {
                        expiry,
                        market,
                        reflector: price,
                        redstone: reference,
                    }
                    .publish(e);
                    None
                }
                None => Some((price, 1)),
            });
        if accepted.is_none() && !window_closed {
            continue;
        }
        let (price, sources) = accepted.unwrap_or((0, 0));
        save(e, key, price);
        PriceRecorded {
            expiry,
            market,
            price,
            sources,
        }
        .publish(e);
    }
}

/// All prices at `expiry` in circuit order. `u64::MAX` means not recorded yet,
/// which no settlement proof accepts.
pub fn batch(e: &Env, expiry: u64) -> Vec<U256> {
    let mut prices = Vec::new(e);
    for market in 0..MARKETS {
        let price: u64 = e
            .storage()
            .persistent()
            .get(&Key::Price(expiry, market))
            .unwrap_or(u64::MAX);
        prices.push_back(num(e, price));
    }
    prices
}
