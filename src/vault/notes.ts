import { recipientContext } from "../chain";
import { contractId } from "../network";
import {
  commitment,
  fmt,
  newNote,
  output,
  spend,
  total,
  type Note,
  type Prove,
} from "../protocol";
import type { NoteTree } from "../tree";
import type { Ledger } from "./ledger";
import type { State } from "./model";
import type { Relay } from "./relay-client";
import { syncVault } from "./sync";

// The browser and the dealers run the same steps with their own prover and
// route to the fee sponsor.
export type Client = { prove: Prove; relay: Relay; ledger: Ledger };
export type Funds = { notes: Note[]; tree: NoteTree };
export type Choose = (minimum: string) => Promise<Funds>;

export class InsufficientFunds extends Error {
  constructor(readonly missing: bigint) {
    super(`Your vault needs $${fmt(missing).toFixed(2)} more for this.`);
  }
}

const byValue = (a: Note, b: Note) => {
  const difference = BigInt(a.value) - BigInt(b.value);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
};

// The one or two notes that cover an amount with the least left over. A proof
// spends at most two.
export function covering(available: Note[], minimum: bigint, tree: NoteTree) {
  const sorted = [...available].sort(byValue);
  const single = sorted.find((note) => BigInt(note.value) >= minimum);
  if (single) return [single];
  let best: Note[] | undefined;
  for (const [index, first] of sorted.entries()) {
    const second = sorted
      .slice(index + 1)
      .find(
        (note) =>
          total([first, note]) >= minimum &&
          tree.generation(commitment(note)) ===
            tree.generation(commitment(first)),
      );
    if (second && (!best || total([first, second]) < total(best)))
      best = [first, second];
  }
  return best;
}

// The saved state can change while a proof runs, so read it when needed and add
// to it instead of replacing it.
export type Vault = {
  state: () => State;
  addNotes: (notes: Note[]) => Promise<unknown>;
};

// Turn one or two notes into two others. No money leaves the vault, so name the
// vault itself as the recipient. A wallet address would link the notes to it.
export async function reissue(
  { prove, relay }: Pick<Client, "prove" | "relay">,
  vault: Pick<Vault, "addNotes">,
  { notes, tree }: Funds,
  values: [bigint, bigint],
) {
  const fresh = values.map((value) => newNote(String(value)));
  const proof = await spend(
    prove,
    notes,
    tree,
    0n,
    await recipientContext(contractId),
    [output(fresh[0]), output(fresh[1])],
  );
  // Save the new secrets first. A lost response must not lose the money.
  await vault.addNotes(fresh);
  await relay("spend", contractId, proof);
}

// Find one or two notes that cover the amount, joining smaller ones as needed.
export async function gather(
  client: Client,
  vault: Vault,
  minimum: bigint,
): Promise<Funds> {
  for (;;) {
    const { available, tree } = await syncVault(vault.state(), client.ledger);
    const notes = covering(available, minimum, tree);
    if (notes) return { notes, tree };
    const missing = minimum - total(available);
    if (missing > 0n) throw new InsufficientFunds(missing);

    const [largest, next] = [...available].sort(byValue).reverse();
    const [a, b] = [largest, next].map((note) =>
      tree.generation(commitment(note)),
    );
    // A note in an older tree has to move to the current one first.
    const inputs = a === b ? [largest, next] : [a < b ? largest : next];
    await reissue(client, vault, { notes: inputs, tree }, [total(inputs), 0n]);
  }
}

// Pay a public amount to any account and keep the rest private.
export async function withdraw(
  client: Client,
  vault: Vault,
  amount: bigint,
  recipient: string,
) {
  if (amount <= 0n) throw Error("Enter an amount above zero.");
  const { notes, tree } = await gather(client, vault, amount);
  const change = newNote(String(total(notes) - amount));
  const proof = await spend(
    client.prove,
    notes,
    tree,
    amount,
    await recipientContext(recipient),
    [output(change), output(newNote("0"))],
  );
  await vault.addNotes([change]);
  await client.relay("spend", recipient, proof);
}
