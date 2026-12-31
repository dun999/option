//! Every note ever issued is a leaf of a Merkle tree, and a proof shows only
//! that its notes are somewhere in it. The circuits fix the depth.
//!
//! Notes are added in pairs, so each addition costs one hash per level. A full
//! tree is kept as it is and a new one starts, so the vault never fills up.

use crate::{num, save, Key};
use soroban_poseidon::PoseidonSponge;
use soroban_sdk::{contracttype, crypto::bn254::Bn254Fr as Fr, vec, Env, Vec, U256};

pub const LEVELS: u32 = 20;
pub const PAIRS_PER_TREE: u32 = 1 << (LEVELS - 1);
/// Notes and nullifiers are also listed in pages. A wallet downloads both
/// lists whole, so it never has to ask a server about its own notes.
pub const PAGE: u32 = 64;
/// How many recent roots stay usable. A proof stays valid while other people
/// add this many pairs. They share one entry because a transaction declares
/// what it writes in advance, before it knows the next root.
pub const ROOTS: u32 = 256;

#[contracttype]
#[derive(Clone)]
pub struct Tree {
    /// Pairs added so far, across every tree.
    pub pairs: u32,
    pub nullifiers: u32,
    /// Oldest first. The last one is current.
    pub roots: Vec<U256>,
    /// The latest left-hand node of each level above the leaves.
    pub frontier: Vec<U256>,
}

type Hasher = PoseidonSponge<3, Fr>;

fn hash(e: &Env, hasher: &mut Hasher, left: &U256, right: &U256) -> U256 {
    hasher.compute_hash(&vec![e, left.clone(), right.clone()])
}

/// Store the root of an empty subtree for each level, and an empty tree.
pub fn initialize(e: &Env) {
    let mut hasher = Hasher::new(e);
    let mut empty = vec![e, num(e, 0)];
    for level in 0..LEVELS {
        let below = empty.get_unchecked(level);
        empty.push_back(hash(e, &mut hasher, &below, &below));
    }
    e.storage().instance().set(&Key::Empty, &empty);
    let tree = Tree {
        pairs: 0,
        nullifiers: 0,
        roots: vec![e, empty.get_unchecked(LEVELS)],
        frontier: empty.slice(1..LEVELS),
    };
    save(e, Key::Tree, tree);
}

pub fn read(e: &Env) -> Tree {
    e.storage().persistent().get(&Key::Tree).unwrap()
}

pub fn page(e: &Env, key: &Key) -> Vec<U256> {
    e.storage().persistent().get(key).unwrap_or(Vec::new(e))
}

fn append(e: &Env, key: Key, values: [U256; 2]) {
    let mut list = page(e, &key);
    list.extend(values);
    save(e, key, list);
}

/// List two spent notes. `vault::nullify` has already checked that they are new.
pub fn log_nullifiers(e: &Env, values: [U256; 2]) {
    let mut tree = read(e);
    append(e, Key::Nullifiers(tree.nullifiers / PAGE), values);
    tree.nullifiers += 2;
    save(e, Key::Tree, tree);
}

pub fn insert(e: &Env, left: U256, right: U256) {
    let mut tree = read(e);
    let empty: Vec<U256> = e.storage().instance().get(&Key::Empty).unwrap();
    let mut hasher = Hasher::new(e);
    let mut index = tree.pairs % PAIRS_PER_TREE;
    let mut node = hash(e, &mut hasher, &left, &right);
    for level in 1..LEVELS {
        node = if index & 1 == 0 {
            tree.frontier.set(level - 1, node.clone());
            hash(e, &mut hasher, &node, &empty.get_unchecked(level))
        } else {
            let sibling = tree.frontier.get_unchecked(level - 1);
            hash(e, &mut hasher, &sibling, &node)
        };
        index >>= 1;
    }

    append(e, Key::Leaves(tree.pairs * 2 / PAGE), [left, right]);

    tree.pairs += 1;
    if tree.pairs.is_multiple_of(PAIRS_PER_TREE) {
        // The last root of a full tree is the only way to spend its notes.
        save(e, Key::Root(node.clone()), true);
    }
    if tree.roots.len() == ROOTS {
        tree.roots.pop_front();
    }
    tree.roots.push_back(node);
    save(e, Key::Tree, tree);
}

pub fn is_known(e: &Env, root: U256) -> bool {
    read(e).roots.contains(&root) || e.storage().persistent().has(&Key::Root(root))
}
