import { useState } from "react";
import { calls, read } from "../chain";
import { backup, persist, hasVault, restore } from "../privacy";
import {
  fmt,
  units,
  newNote,
  exit,
  commitment,
  tradeId,
  type Note,
} from "../protocol";
import {
  client,
  create,
  fundWallet,
  walletSend,
  recipient,
} from "../vault/wallet";
import type { State, Session, Deal } from "../vault/model";
import { coveringNote, ledger, syncVault, reservedInputs } from "../vault/sync";
import { openPosition, settlePosition } from "../vault/trades";
import { short, download } from "./download";
import { money } from "./charts";
import type { Login } from "./dialogs";
import type { useTask } from "./use-task";
import type { useNavigation } from "./use-navigation";
import { useSettlementWatch } from "./use-settlement-watch";

const STARTING_DEPOSIT = 1000;

type Snapshot = { session: Session; balance: number; available: Note[] };

export function useVault(
  { run, setBusy, setToast }: ReturnType<typeof useTask>,
  { navigate, setModal }: ReturnType<typeof useNavigation>,
) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [amount, setAmount] = useState("1000");
  const state = snapshot?.session.v;
  const connect = () =>
    setModal(hasVault() ? "Unlock vault" : "Connect wallet");

  function current() {
    if (!snapshot)
      throw Error("No local vault. Create one or import a backup.");
    return snapshot;
  }

  async function commit(next: Snapshot) {
    await persist(next.session);
    setSnapshot(next);
    return next;
  }

  // Checkpoint new secrets before sending. A failed relay or interrupted RPC
  // must leave enough information to recover from the encrypted local vault.
  async function save(next: State) {
    const { session, balance, available } = current();
    const reserved = reservedInputs(next.deals);
    return commit({
      session: { ...session, v: next },
      balance,
      available: available.filter((n) => !reserved.has(commitment(n))),
    });
  }

  async function sync(session = current().session) {
    const [{ state, available }, balance] = await Promise.all([
      syncVault(session.v),
      read(calls.balance(session.v.address)),
    ]);
    await commit({
      session: { ...session, v: state },
      available,
      balance: fmt(balance),
    });
  }

  // Save the note's secret before sending, or an interrupted deposit is lost.
  async function shield(session: Session, value: string) {
    const note = newNote(value);
    const { v } = session;
    const next = { ...session, v: { ...v, notes: [...v.notes, note] } };
    await commit({
      session: next,
      balance: snapshot?.balance ?? 0,
      available: snapshot?.available ?? [],
    });
    await walletSend(v, note);
    return next;
  }

  const login = (kind: Login, pass: string, raw?: string) =>
    run("Opening vault", async () => {
      const session =
        kind === "Unlock" || kind === "Restore"
          ? await restore(pass, raw)
          : await create(pass, kind === "Local");
      if (
        kind !== "Unlock" &&
        hasVault() &&
        !confirm(
          "Replace the encrypted local vault? Keep a backup of the current vault first.",
        )
      )
        return;
      await commit({ session, balance: 0, available: [] });
      setModal("");
      if (kind !== "Local") {
        await sync(session);
        setToast("Vault unlocked");
        return;
      }
      // A local wallet only ever holds test credits, so make it ready to trade.
      setBusy("Funding Testnet wallet");
      await fundWallet(session.v.address);
      setBusy("Claiming test USD");
      await walletSend(session.v);
      setBusy("Shielding $" + money(STARTING_DEPOSIT, 0));
      await sync(await shield(session, units(STARTING_DEPOSIT)));
      setToast("Wallet ready to trade");
    });

  async function choose(minimum: string) {
    const { available } = await syncVault(current().session.v);
    const note = coveringNote(available, minimum);
    if (!note) {
      navigate("Vault");
      throw Error(
        "Shield a single note of at least $" +
          money(fmt(minimum)) +
          " to cover this trade.",
      );
    }
    return note;
  }

  const claim = () =>
    run("Claiming test USD", async () => {
      await walletSend(current().session.v);
      await sync();
    });
  const deposit = () =>
    run("Shielding funds", async () => {
      await sync(await shield(current().session, units(amount)));
      setToast("Shielded note received");
    });
  const spend = (note: Note) =>
    run("Proving withdrawal", async () => {
      const { v } = current().session;
      const proof = await exit(
        client.prove,
        note,
        await client.recent(),
        recipient(v),
      );
      await client.relay("withdraw", v.address, proof);
      await sync();
      setToast("Returned to public test USD balance");
    });
  const exportBackup = () =>
    run("Exporting", async () => {
      const { session } = current();
      download(await backup(session), short(session.v.address) + ".option");
    });
  const finish = (deal: Deal) =>
    run("Checking expiry", async () => {
      try {
        await settlePosition(client, deal, () => setBusy("Proving settlement"));
      } catch (cause) {
        // The other trader may have settled while this proof was running.
        if ((await ledger.status(tradeId(deal.terms))) !== 2) throw cause;
      }
      await sync();
      setToast("Settlement confirmed");
    });
  const retryOpen = (deal: Deal) =>
    run("Retrying submission", async () => {
      const next = await openPosition(client, current().session.v, deal, true);
      const saved = await save(next);
      await sync(saved.session);
    });

  useSettlementWatch(state?.deals, () =>
    run("Position settled. Syncing", async () => {
      await sync();
      setToast("Position settled");
    }),
  );

  return {
    state,
    connect,
    login,
    choose,
    save,
    sync,
    finish,
    retryOpen,
    lock: () => setSnapshot(undefined),
    controls: {
      balance: snapshot?.balance ?? 0,
      notes: snapshot?.available ?? [],
      amount,
      setAmount,
      claim,
      deposit,
      spend,
      exportBackup,
    },
  };
}
