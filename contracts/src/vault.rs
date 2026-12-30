//! Public test balances and shielded notes. A note is a Poseidon commitment to
//! an owner, a salt and a value. Spending one publishes its nullifier.

use crate::{
    amount,
    error::{ensure, Error},
    num, save, signal, Key,
};
use soroban_poseidon::poseidon_hash;
use soroban_sdk::{crypto::bn254::Bn254Fr as Fr, vec, xdr::ToXdr, Address, Env, Vec, U256};

/// The circuits accept values below 2^60 micro-dollars.
const VALUE_LIMIT: u64 = 1 << 60;
/// Each proof hides its note among this many candidates.
const RING: u32 = 4;
/// How many recent notes wallets can draw candidates from.
const RECENT: u32 = 32;

pub fn balance(e: &Env, user: Address) -> u64 {
    e.storage()
        .persistent()
        .get(&Key::Balance(user))
        .unwrap_or(0)
}

pub fn credit(e: &Env, user: Address, value: u64) {
    let total = balance(e, user.clone()) + value;
    save(e, Key::Balance(user), total);
}

pub fn deposit(e: &Env, user: Address, owner: U256, salt: U256, value: u64) -> U256 {
    user.require_auth();
    ensure(e, value > 0 && value < VALUE_LIMIT, Error::InvalidAmount);
    // Payout notes use salts of 2^128 and above, so a deposit cannot take the
    // place of one.
    ensure(e, salt.to_u128().is_some(), Error::InvalidSignals);
    let available = balance(e, user.clone());
    ensure(e, value <= available, Error::InsufficientBalance);

    let note = poseidon_hash::<4, Fr>(e, &vec![e, owner, salt, num(e, value)]);
    save(e, Key::Balance(user), available - value);
    issue(e, note.clone());
    note
}

pub fn recent(e: &Env) -> Vec<U256> {
    e.storage()
        .persistent()
        .get(&Key::Recent)
        .unwrap_or(Vec::new(e))
}

pub fn is_unspent(e: &Env, note: U256, nullifier: U256) -> bool {
    let store = e.storage().persistent();
    store.has(&Key::Note(note)) && !store.has(&Key::Spent(nullifier))
}

pub fn issue(e: &Env, note: U256) {
    let key = Key::Note(note.clone());
    ensure(e, !e.storage().persistent().has(&key), Error::NoteExists);
    save(e, key, true);

    let mut notes = recent(e);
    if notes.len() >= RECENT {
        notes.pop_front();
    }
    notes.push_back(note);
    save(e, Key::Recent, notes);
}

/// Spend the note behind a nullifier. The proof shows it is one of the
/// candidates starting at `candidates`, so every candidate must exist.
pub fn spend(e: &Env, signals: &Vec<U256>, nullifier: u32, candidates: u32) {
    let spent = Key::Spent(signal(e, signals, nullifier));
    ensure(e, !e.storage().persistent().has(&spent), Error::NoteSpent);
    for i in candidates..candidates + RING {
        let note = Key::Note(signal(e, signals, i));
        ensure(e, e.storage().persistent().has(&note), Error::UnknownNote);
    }
    save(e, spent, true);
}

pub fn withdraw(e: &Env, to: Address, signals: &Vec<U256>) {
    // The proof names its recipient as two 16-byte halves of an account key,
    // so nobody can redirect a withdrawal. Contract addresses are shorter.
    let xdr = to.clone().to_xdr(e);
    ensure(e, xdr.len() == 44, Error::WrongRecipient);
    for i in 0..2 {
        let half: [u8; 16] = xdr.slice(12 + i * 16..28 + i * 16).try_into().unwrap();
        let expected = U256::from_u128(e, u128::from_be_bytes(half));
        ensure(
            e,
            signal(e, signals, i + 6) == expected,
            Error::WrongRecipient,
        );
    }
    spend(e, signals, 0, 2);
    credit(e, to, amount(e, signals, 1));
}
