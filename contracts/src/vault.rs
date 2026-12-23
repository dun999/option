use crate::{num, save, Key};
use soroban_poseidon::poseidon_hash;
use soroban_sdk::{crypto::bn254::Bn254Fr as Fr, vec, xdr::ToXdr, Address, Env, Vec, U256};
pub fn balance(e: &Env, a: Address) -> u64 {
    e.storage().persistent().get(&Key::Balance(a)).unwrap_or(0)
}
pub fn credit(e: &Env, a: Address, v: u64) {
    save(e, Key::Balance(a.clone()), balance(e, a) + v);
}
pub fn deposit(e: &Env, a: Address, owner: U256, salt: U256, value: u64) -> U256 {
    a.require_auth();
    let old = balance(e, a.clone());
    assert!(salt.to_u128().is_some() && value > 0 && value < 1 << 60 && value <= old);
    let note = poseidon_hash::<4, Fr>(e, &vec![e, owner, salt, num(e, value)]);
    save(e, Key::Balance(a), old - value);
    issue(e, note.clone());
    note
}
pub fn issue(e: &Env, n: U256) {
    assert!(!e.storage().persistent().has(&Key::Note(n.clone())));
    save(e, Key::Note(n.clone()), true);
    let mut recent: Vec<U256> = e
        .storage()
        .persistent()
        .get(&Key::Recent)
        .unwrap_or(Vec::new(e));
    if recent.len() >= 32 {
        recent.pop_front();
    }
    recent.push_back(n);
    save(e, Key::Recent, recent);
}
pub fn spend(e: &Env, s: &Vec<U256>, null: u32, start: u32) {
    let key = Key::Spent(s.get(null).unwrap());
    assert!(!e.storage().persistent().has(&key));
    for i in start..start + 4 {
        assert!(e.storage().persistent().has(&Key::Note(s.get(i).unwrap())));
    }
    save(e, key, true);
}
pub fn withdraw(e: &Env, to: Address, s: &Vec<U256>) {
    let key = to.clone().to_xdr(e);
    assert_eq!(key.len(), 44);
    for i in 0..2 {
        let part: [u8; 16] = key.slice(12 + i * 16..28 + i * 16).try_into().unwrap();
        assert!(s.get(i + 6).unwrap() == U256::from_u128(e, u128::from_be_bytes(part)));
    }
    spend(e, s, 0, 2);
    credit(
        e,
        to,
        s.get(1).unwrap().to_u128().unwrap().try_into().unwrap(),
    );
}
