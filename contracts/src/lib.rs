#![no_std]
mod oracle;
mod vault;
mod verifier;
use soroban_sdk::{
    contract, contractimpl, contracttype, Address, BytesN, Env, IntoVal, Val, Vec, U256,
};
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
fn save<T: IntoVal<Env, Val>>(e: &Env, k: Key, v: T) {
    let db = e.storage().persistent();
    db.set(&k, &v);
    db.extend_ttl(&k, 800000, 1100000);
}
fn num(e: &Env, v: u64) -> U256 {
    U256::from_u128(e, v as u128)
}
fn time(s: &Vec<U256>, i: u32) -> u64 {
    s.get(i).unwrap().to_u128().unwrap().try_into().unwrap()
}

#[contract]
pub struct OptionMarket;
#[contractimpl]
impl OptionMarket {
    pub fn faucet(e: Env, user: Address) {
        user.require_auth();
        vault::credit(&e, user, 10000_000000);
    }
    pub fn balance(e: Env, user: Address) -> u64 {
        vault::balance(&e, user)
    }
    pub fn deposit(e: Env, user: Address, owner: U256, salt: U256, value: u64) -> U256 {
        vault::deposit(&e, user, owner, salt, value)
    }
    pub fn recent(e: Env) -> Vec<U256> {
        e.storage()
            .persistent()
            .get(&Key::Recent)
            .unwrap_or(Vec::new(&e))
    }
    pub fn note(e: Env, id: U256, nf: U256) -> bool {
        e.storage().persistent().has(&Key::Note(id))
            && !e.storage().persistent().has(&Key::Spent(nf))
    }
    pub fn status(e: Env, id: U256) -> u32 {
        e.storage().persistent().get(&Key::Trade(id)).unwrap_or(0)
    }
    pub fn open(e: Env, bp: BytesN<256>, b: Vec<U256>, sp: BytesN<256>, s: Vec<U256>) {
        let id = b.get(0).unwrap();
        assert!(s.get(0).unwrap() == id && Self::status(e.clone(), id.clone()) == 0);
        let expiry = time(&b, 3);
        let deadline = time(&b, 4);
        let now = e.ledger().timestamp();
        assert!(
            expiry % 300 == 0 && expiry <= now + 33 * 86400 && deadline < expiry && now < deadline
        );
        assert!(
            time(&s, 3) == expiry
                && time(&s, 4) == deadline
                && time(&b, 5) == 0
                && time(&s, 5) == 1
        );
        verifier::check(&e, verifier::FUND, bp, &b);
        verifier::check(&e, verifier::FUND, sp, &s);
        vault::spend(&e, &b, 1, 6);
        vault::spend(&e, &s, 1, 6);
        vault::issue(&e, b.get(2).unwrap());
        vault::issue(&e, s.get(2).unwrap());
        save(&e, Key::Trade(id), 1u32);
    }
    pub fn sample(e: Env, expiry: u64, start: u32, end: u32) {
        oracle::sample(&e, expiry, start, end)
    }
    pub fn batch(e: Env, expiry: u64) -> Vec<U256> {
        oracle::batch(&e, expiry)
    }
    pub fn settle(e: Env, p: BytesN<256>, s: Vec<U256>) {
        let id = s.get(0).unwrap();
        assert!(Self::status(e.clone(), id.clone()) == 1);
        let expiry = time(&s, 3);
        assert!(e.ledger().timestamp() >= expiry && s.len() == 5);
        let mut signals = s.clone();
        signals.append(&oracle::batch(&e, expiry));
        verifier::check(&e, verifier::SETTLE, p, &signals);
        vault::issue(&e, s.get(1).unwrap());
        vault::issue(&e, s.get(2).unwrap());
        save(&e, Key::Trade(id), 2u32);
    }
    pub fn withdraw(e: Env, to: Address, p: BytesN<256>, s: Vec<U256>) {
        verifier::check(&e, verifier::EXIT, p, &s);
        vault::withdraw(&e, to, &s);
    }
}
