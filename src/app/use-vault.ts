import { useRef, useState } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { network } from "../network";
import { backup, hasVault, persist, restore } from "../privacy";
import {
  commitment,
  fmt,
  newNote,
  STATUS,
  total,
  tradeId,
  units,
  type Note,
} from "../protocol";
import * as account from "../vault/account";
import { acceptBid } from "../vault/exits";
import type { Bid, Deal, Offer, Session, State } from "../vault/model";
import {
  gather,
  InsufficientFunds,
  withdraw,
  type Vault,
} from "../vault/notes";
import { reservedInputs, syncVault } from "../vault/sync";
import { openPosition, prepareOpening, settlePosition } from "../vault/trades";
import { client, create, signer } from "../vault/wallet";
import { money } from "./charts";
import type { Login } from "./dialogs";
import { download, short } from "./download";
import type { useNavigation } from "./use-navigation";
import { useSettlementWatch } from "./use-settlement-watch";
import type { useTask } from "./use-task";

const STARTING_DEPOSIT = units(1000);
// A new Testnet account gets 10,000 XLM. Keep some for fees and the reserve.
const STARTING_SWAP = units(9000);
const FEE_RESERVE = BigInt(units(5));

type Snapshot = {
  session: Session;
  public: account.Balances;
  available: Note[];
};

export function useVault(
  { run, setBusy, setToast }: ReturnType<typeof useTask>,
  { navigate, setModal }: ReturnType<typeof useNavigation>,
) {
  const [prompt, setPrompt] = useState<AbortController>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  // A task runs across many renders and must always see its own last save.
  const latest = useRef<Snapshot>(undefined);
  const state = snapshot?.session.v;
  const connect = () =>
    setModal(hasVault() ? "Unlock vault" : "Connect wallet");

  function current() {
    if (!latest.current)
      throw Error("No local vault. Create one or import a backup.");
    return latest.current;
  }
  const vaultState = () => current().session.v;

  async function commit(next: Snapshot) {
    await persist(next.session);
    latest.current = next;
    setSnapshot(next);
  }

  // Checkpoint new secrets before sending. A failed relay or interrupted RPC
  // must leave enough information to recover from the encrypted local vault.
  async function save(next: State) {
    const { session, available, ...rest } = current();
    const reserved = reservedInputs(next.deals);
    await commit({
      ...rest,
      session: { ...session, v: next },
      available: available.filter((n) => !reserved.has(commitment(n))),
    });
  }

  const vault: Vault = {
    state: vaultState,
    addNotes: (notes) =>
      save({ ...vaultState(), notes: [...vaultState().notes, ...notes] }),
  };

  async function sync() {
    const { address } = vaultState();
    const [{ state, available }, held] = await Promise.all([
      syncVault(vaultState(), client.ledger),
      account.balances(address),
    ]);
    const { session } = current();
    await commit({
      session: { ...session, v: state },
      available,
      public: held,
    });
  }

  // Save the note's secret before sending, or an interrupted deposit is lost.
  async function shield(value: string) {
    const note = newNote(value);
    await vault.addNotes([note]);
    await account.deposit(
      vaultState().address,
      note,
      signer(vaultState(), setPrompt),
    );
  }

  const login = (kind: Login, pass: string, raw?: string) =>
    run("Opening vault", async () => {
      const session =
        kind === "Unlock" || kind === "Restore"
          ? await restore(pass, raw)
          : await create(pass, kind, setPrompt);
      if (
        kind !== "Unlock" &&
        hasVault() &&
        !confirm(
          "Replace the encrypted local vault? Keep a backup of the current vault first.",
        )
      )
        return;
      await commit({ session, public: {}, available: [] });
      setModal("");
      if (kind !== "Local") {
        if (kind !== "Unlock" && kind !== "Restore") navigate("Vault");
        setBusy("Reading the ledger");
        await sync();
        setToast("Vault unlocked");
        return;
      }
      // A new local wallet is empty. Testnet pays for it, so make it ready.
      const { address } = session.v;
      try {
        setBusy(`Creating your ${network.name} account`);
        await account.createAccount(address);
        setBusy("Buying USDC on the Stellar exchange");
        await account.swap(address, BigInt(STARTING_SWAP), signer(session.v));
        setBusy(`Moving $${money(fmt(STARTING_DEPOSIT), 0)} into your vault`);
        await shield(STARTING_DEPOSIT);
        await sync();
      } catch (cause) {
        // Keep the saved wallet. Read back completed steps without resubmitting.
        navigate("Vault");
        setBusy("Checking wallet balances");
        await sync().catch(() => {});
        throw cause;
      }
      setToast("Wallet ready to trade");
    });

  async function choose(minimum: string) {
    try {
      return await gather(client, vault, BigInt(minimum));
    } catch (cause) {
      if (cause instanceof InsufficientFunds) navigate("Vault");
      throw cause;
    }
  }

  const createAccount = () =>
    run("Creating your account", async () => {
      await account.createAccount(vaultState().address);
      await sync();
      setToast("Your account has 10,000 XLM");
    });
  const buyDollars = (xlm: string) =>
    run("Buying USDC", async () => {
      const amount = BigInt(units(xlm));
      const { xlm: held = 0n } = await account.balances(vaultState().address);
      if (amount > held - FEE_RESERVE)
        throw Error(
          `Keep at least ${fmt(FEE_RESERVE)} XLM in the account for fees.`,
        );
      await account.swap(
        vaultState().address,
        amount,
        signer(vaultState(), setPrompt),
      );
      await sync();
      setToast("USDC received");
    });
  const deposit = (amount: string) =>
    run("Moving USDC into your vault", async () => {
      await shield(units(amount));
      await sync();
      setToast("The money is private now");
    });
  const pay = (amount: string, to: string) =>
    run("Proving the withdrawal", async () => {
      const recipient = to.trim();
      const isAccount = StrKey.isValidEd25519PublicKey(recipient);
      if (!isAccount && !StrKey.isValidContract(recipient))
        throw Error("Enter a Stellar address that starts with G or C.");
      if (isAccount && (await account.balances(recipient)).usdc === undefined)
        throw Error("That account does not accept USDC yet.");
      await withdraw(client, vault, BigInt(units(amount)), recipient);
      await sync();
      setToast("USDC sent");
    });
  const exportBackup = () =>
    run("Exporting", async () => {
      const { session } = current();
      download(await backup(session), short(session.v.address) + ".option");
    });

  async function accept(offer: Offer) {
    const deal = await prepareOpening(client, vaultState(), offer, choose);
    await save({ ...vaultState(), deals: [deal, ...vaultState().deals] });
    navigate("Portfolio");
    setBusy(`Opening on ${network.name}`);
    await save(await openPosition(client, vaultState(), deal));
    await sync();
    setToast("Position opened");
  }
  async function leave(id: string, bid: Bid) {
    const accepted = await acceptBid(client, vaultState(), id, bid);
    await save(accepted.state);
    setBusy(`Closing on ${network.name}`);
    await client.relay(...accepted.command);
    await sync();
    setToast(`$${money(fmt(bid.price))} is in your vault`);
  }
  const finish = (deal: Deal) =>
    run("Checking expiry", async () => {
      try {
        await settlePosition(client, deal, () => setBusy("Proving settlement"));
      } catch (cause) {
        // The other trader may have settled while this proof was running.
        const status = await client.ledger.status(tradeId(deal.terms));
        if (status !== STATUS.settled) throw cause;
      }
      await sync();
      setToast("Settlement confirmed");
    });
  const retryOpen = (deal: Deal) =>
    run("Retrying submission", async () => {
      await save(await openPosition(client, vaultState(), deal, true));
      await sync();
    });

  useSettlementWatch(state?.deals, () =>
    run("A position changed. Syncing", async () => {
      await sync();
      setToast("Portfolio updated");
    }),
  );

  return {
    state,
    vaultState,
    connect,
    login,
    choose,
    save,
    sync,
    accept,
    leave,
    finish,
    retryOpen,
    lock() {
      latest.current = undefined;
      setSnapshot(undefined);
    },
    prompt,
    controls: {
      held: snapshot?.public ?? {},
      available: total(snapshot?.available ?? []),
      createAccount,
      buyDollars,
      deposit,
      pay,
      exportBackup,
    },
  };
}
