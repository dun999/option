use crate::{num, save, Key};
use soroban_sdk::{contracttype, symbol_short, vec, Address, Env, Symbol, Vec, U256};
#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}
#[contracttype]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}
const TICKERS: [&str; 25] = [
    "BTC", "ETH", "XLM", "SOL", "XRP", "ADA", "AVAX", "DOT", "LINK", "ATOM", "UNI", "DAI", "USDC",
    "USDT", "EURC", "MATIC", "EUR", "GBP", "CHF", "CAD", "MXN", "ARS", "BRL", "THB", "XAU",
];
fn feed(e: &Env, idx: u32) -> Address {
    Address::from_str(
        e,
        if idx < 16 {
            "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"
        } else {
            "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W"
        },
    )
}
pub fn sample(e: &Env, expiry: u64, start: u32, end: u32) {
    let now = e.ledger().timestamp();
    assert!(expiry % 300 == 0 && now >= expiry && start < end && end <= 25);
    for i in start..end {
        let key = Key::Price(expiry, i);
        if e.storage().persistent().has(&key) {
            continue;
        }
        let address = feed(e, i);
        let args = vec![
            e,
            soroban_sdk::IntoVal::into_val(&Asset::Other(Symbol::new(e, TICKERS[i as usize])), e),
            soroban_sdk::IntoVal::into_val(&expiry, e),
        ];
        let mut v = 0u64;
        if let Ok(Ok(Some(p))) = e.try_invoke_contract::<Option<PriceData>, soroban_sdk::Error>(
            &address,
            &symbol_short!("price"),
            args,
        ) {
            if p.timestamp == expiry && p.price > 0 && p.price / 100000000 < (1 << 60) {
                v = (p.price / 100000000) as u64;
            }
        }
        if v > 0 || now >= expiry + 7200 {
            save(e, key, v);
        }
    }
}
pub fn batch(e: &Env, expiry: u64) -> Vec<U256> {
    let mut result = Vec::new(e);
    for i in 0..25 {
        let v: u64 = e
            .storage()
            .persistent()
            .get(&Key::Price(expiry, i))
            .unwrap_or(u64::MAX);
        result.push_back(num(e, v));
    }
    result
}
