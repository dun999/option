import { poseidon2 } from "poseidon-lite";

// The same tree as contracts/src/tree.rs. Wallets download every note and find
// their own place in it, so no server learns which notes they hold.
export const LEVELS = 20;
export const NOTES_PER_TREE = 2 ** LEVELS;
export const NOTES_PER_PAGE = 64;

const hash = (left: string, right: string) =>
  poseidon2([left, right]).toString();

const empty = ["0"];
for (let level = 0; level < LEVELS; level++)
  empty.push(hash(empty[level], empty[level]));
export const EMPTY_ROOT = empty[LEVELS];

export type Place = { root: string; index: number; siblings: string[] };

export class NoteTree {
  // One set of levels per tree. Level 0 holds the notes themselves.
  private readonly trees: string[][][] = [];
  private readonly positions = new Map<string, number>();
  private count = 0;

  constructor(notes: string[] = []) {
    this.add(notes);
  }

  get size() {
    return this.count;
  }

  // The root of the tree that is still growing, or just finished.
  get root() {
    const latest = this.trees.at(-1);
    return latest?.[LEVELS]?.[0] ?? EMPTY_ROOT;
  }

  // Two notes can share a proof only when they are in the same tree.
  generation(note: string) {
    return Math.floor((this.positions.get(note) ?? 0) / NOTES_PER_TREE);
  }

  has(note: string) {
    return this.positions.has(note);
  }

  add(notes: string[]) {
    for (let start = 0; start < notes.length;) {
      const offset = this.count % NOTES_PER_TREE;
      if (offset === 0)
        this.trees.push(Array.from({ length: LEVELS + 1 }, () => []));
      const batch = notes.slice(start, start + NOTES_PER_TREE - offset);
      batch.forEach((note, i) => {
        if (note !== "0") this.positions.set(note, this.count + i);
      });
      this.grow(this.trees[this.trees.length - 1], offset, batch);
      this.count += batch.length;
      start += batch.length;
    }
  }

  // Only the nodes above new notes change.
  private grow(levels: string[][], offset: number, notes: string[]) {
    levels[0].push(...notes);
    let first = offset;
    for (let level = 0; level < LEVELS; level++) {
      const nodes = levels[level];
      first >>= 1;
      for (let i = first; i * 2 < nodes.length; i++)
        levels[level + 1][i] = hash(
          nodes[i * 2],
          nodes[i * 2 + 1] ?? empty[level],
        );
    }
  }

  locate(note: string): Place {
    const position = this.positions.get(note);
    if (position === undefined)
      throw Error("The ledger has no such note yet. Sync the vault.");
    const levels = this.trees[Math.floor(position / NOTES_PER_TREE)];
    const index = position % NOTES_PER_TREE;
    const siblings = Array.from(
      { length: LEVELS },
      (_, level) => levels[level][(index >> level) ^ 1] ?? empty[level],
    );
    return { root: levels[LEVELS][0], index, siblings };
  }
}
