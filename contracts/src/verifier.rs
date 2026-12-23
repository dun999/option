use soroban_poseidon::Field;
use soroban_sdk::{
    crypto::bn254::{Bn254Fr as Fr, Bn254G1Affine as G1, Bn254G2Affine as G2},
    vec, Bytes, BytesN, Env, Vec, U256,
};
pub const FUND: &[u8] = include_bytes!("fund.vk");
pub const EXIT: &[u8] = include_bytes!("exit.vk");
pub const SETTLE: &[u8] = include_bytes!("settle.vk");

fn g1(b: &Bytes, i: u32) -> G1 {
    G1::from_bytes(b.slice(i..i + 64).try_into().unwrap())
}
fn g2(b: &Bytes, i: u32) -> G2 {
    G2::from_bytes(b.slice(i..i + 128).try_into().unwrap())
}

pub fn check(e: &Env, key: &[u8], p: BytesN<256>, signals: &Vec<U256>) {
    let vk = Bytes::from_slice(e, key);
    assert_eq!(vk.len(), 512 + signals.len() * 64);
    let proof: Bytes = p.into();
    let bn = e.crypto().bn254();
    let mut acc = g1(&vk, 448);
    let order = Fr::modulus(e);
    for (i, v) in signals.iter().enumerate() {
        assert!(v < order);
        acc = bn.g1_add(
            &acc,
            &bn.g1_mul(&g1(&vk, 512 + 64 * i as u32), &Fr::from_u256(v)),
        );
    }
    assert!(bn.pairing_check(
        vec![e, -g1(&proof, 0), g1(&vk, 0), acc, g1(&proof, 192)],
        vec![e, g2(&proof, 64), g2(&vk, 64), g2(&vk, 192), g2(&vk, 320)]
    ));
}
