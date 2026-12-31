import { calls, download, read } from "../chain";
import { NoteTree } from "../tree";

// Everything a vault reads from the contract. Tests and offline checks replace
// the network with their own.
const network = {
  status: (id: string) => read(calls.status(id)),
  holder: (id: string) => read(calls.holder(id)),
  prices: (expiry: number) => read(calls.batch(expiry)),
  download,
};

export function createLedger({ download, ...reads } = network) {
  const tree = new NoteTree();
  const nullifiers = new Set<string>();
  let queue: Promise<unknown> = Promise.resolve();

  async function update() {
    const { Leaves, Nullifiers, root } = await download({
      Leaves: tree.size,
      Nullifiers: nullifiers.size,
    });
    tree.add(Leaves);
    for (const nullifier of Nullifiers) nullifiers.add(nullifier);
    // A proof against another root would be refused, so find out here.
    if (tree.root !== root)
      throw Error("The note list does not match the ledger. Reload the page.");
    return { tree, nullifiers };
  }

  return {
    ...reads,
    // Each caller gets notes at least as new as its own call. Sharing a
    // download that is already running could miss a trade read just before.
    notes(): ReturnType<typeof update> {
      const result = queue.then(update);
      queue = result.catch(() => {});
      return result;
    },
  };
}
export type Ledger = ReturnType<typeof createLedger>;

export const ledger = createLedger();
