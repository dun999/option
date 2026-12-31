//! Groth16 verification over BN254 with Soroban's host functions.

use crate::error::{ensure, Error};
use soroban_poseidon::Field;
use soroban_sdk::{
    crypto::bn254::{Bn254Fr as Fr, Bn254G1Affine as G1, Bn254G2Affine as G2},
    vec, Bytes, BytesN, Env, Vec, U256,
};

pub const FUND: &[u8] = include_bytes!("fund.vk");
pub const SPEND: &[u8] = include_bytes!("spend.vk");
pub const SETTLE: &[u8] = include_bytes!("settle.vk");
pub const CLOSE: &[u8] = include_bytes!("close.vk");
pub const TRANSFER: &[u8] = include_bytes!("transfer.vk");

/// alpha (G1), beta, gamma and delta (G2), then one G1 point per signal plus
/// a constant term.
const CONSTANT: u32 = 448;
const POINT: u32 = 64;
const SIGNALS: u32 = CONSTANT + POINT;

fn g1(bytes: &Bytes, at: u32) -> G1 {
    G1::from_bytes(bytes.slice(at..at + 64).try_into().unwrap())
}

fn g2(bytes: &Bytes, at: u32) -> G2 {
    G2::from_bytes(bytes.slice(at..at + 128).try_into().unwrap())
}

pub fn check(e: &Env, key: &[u8], proof: BytesN<256>, signals: &Vec<U256>) {
    let vk = Bytes::from_slice(e, key);
    ensure(
        e,
        vk.len() == SIGNALS + signals.len() * POINT,
        Error::InvalidSignals,
    );
    let proof: Bytes = proof.into();
    let bn = e.crypto().bn254();
    let order = Fr::modulus(e);
    let mut points = Vec::new(e);
    let mut scalars = Vec::new(e);
    for (i, value) in signals.iter().enumerate() {
        // A value above the field order would be an alias of a smaller one and
        // could give one note two nullifiers.
        ensure(e, value < order, Error::InvalidSignals);
        points.push_back(g1(&vk, SIGNALS + POINT * i as u32));
        scalars.push_back(Fr::from_u256(value));
    }
    let sum = bn.g1_add(&g1(&vk, CONSTANT), &bn.g1_msm(points, scalars));
    let valid = bn.pairing_check(
        vec![e, -g1(&proof, 0), g1(&vk, 0), sum, g1(&proof, 192)],
        vec![e, g2(&proof, 64), g2(&vk, 64), g2(&vk, 192), g2(&vk, 320)],
    );
    ensure(e, valid, Error::InvalidProof);
}
