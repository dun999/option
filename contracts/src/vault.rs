//! Real dollars go in and out here. A note is a Poseidon commitment to an
//! owner, a salt and a value. Spending one publishes its nullifier, which
//! nobody can link to the note.

use crate::{
    amount, config,
    error::{ensure, Error},
    num, save, signal, tree, verifier, Key,
};
use soroban_poseidon::{poseidon_hash, Field};
use soroban_sdk::{
    crypto::bn254::Bn254Fr as Fr, token::TokenClient, vec, xdr::ToXdr, Address, Bytes, BytesN, Env,
    Vec, U256,
};

/// The circuits accept values below 2^60 micro-dollars.
const VALUE_LIMIT: u64 = 1 << 60;
/// Stellar assets have seven decimals and notes have six.
pub const TOKEN_UNITS: i128 = 10;

/// A proof's context starts with its purpose, so a payment for a position can
/// never be used as a withdrawal.
pub const WITHDRAWAL: u8 = 0;
pub const PURCHASE: u8 = 1;

fn pay(e: &Env, from: &Address, to: &Address, value: u64) {
    let token = TokenClient::new(e, &config(e).token);
    let result = token.try_transfer(from, to, &(i128::from(value) * TOKEN_UNITS));
    ensure(e, matches!(result, Ok(Ok(()))), Error::PaymentFailed);
}

pub fn deposit(e: &Env, user: Address, owner: U256, salt: U256, value: u64) -> U256 {
    user.require_auth();
    ensure(e, value > 0 && value < VALUE_LIMIT, Error::InvalidAmount);
    let order = Fr::modulus(e);
    ensure(e, owner < order && salt < order, Error::InvalidSignals);
    pay(e, &user, &e.current_contract_address(), value);
    let note = poseidon_hash::<4, Fr>(e, &vec![e, owner, salt, num(e, value)]);
    tree::insert(e, note.clone(), num(e, 0));
    note
}

pub fn is_spent(e: &Env, nullifier: U256) -> bool {
    e.storage().persistent().has(&Key::Spent(nullifier))
}

/// Mark the two notes behind a proof as spent. The proof shows that both are
/// in the tree with this root.
pub fn nullify(e: &Env, signals: &Vec<U256>, first: u32, root: u32) {
    let known = tree::is_known(e, signal(e, signals, root));
    ensure(e, known, Error::UnknownRoot);
    let nullifiers = [first, first + 1].map(|i| signal(e, signals, i));
    for nullifier in nullifiers.clone() {
        ensure(e, !is_spent(e, nullifier.clone()), Error::NoteSpent);
        save(e, Key::Spent(nullifier), true);
    }
    tree::log_nullifiers(e, nullifiers);
}

/// Two 16-byte halves of a hash, small enough to be public signals.
pub fn context(e: &Env, purpose: u8, subject: &Bytes) -> [U256; 2] {
    let mut data = Bytes::from_array(e, &[purpose]);
    data.append(subject);
    let digest = e.crypto().sha256(&data).to_array();
    [0, 16].map(|at| {
        let half: [u8; 16] = digest[at..at + 16].try_into().unwrap();
        U256::from_u128(e, u128::from_be_bytes(half))
    })
}

pub fn has_context(e: &Env, signals: &Vec<U256>, expected: &[U256; 2]) -> bool {
    signal(e, signals, 6) == expected[0] && signal(e, signals, 7) == expected[1]
}

/// Signals: two nullifiers, two new notes, tree root, public amount, then the
/// context in two halves.
pub fn spend(e: &Env, to: Address, proof: BytesN<256>, s: &Vec<U256>) {
    // The proof names its recipient, so nobody can redirect the money.
    let expected = context(e, WITHDRAWAL, &to.clone().to_xdr(e));
    ensure(e, has_context(e, s, &expected), Error::WrongRecipient);
    verifier::check(e, verifier::SPEND, proof, s);
    nullify(e, s, 0, 4);
    tree::insert(e, signal(e, s, 2), signal(e, s, 3));
    let value = amount(e, s, 5);
    if value > 0 {
        pay(e, &e.current_contract_address(), &to, value);
    }
}
