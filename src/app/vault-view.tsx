import {
  Download,
  ExternalLink,
  EyeOff,
  Plus,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { commitment, fmt, type Note } from "../protocol";
import { money } from "./charts";

export function VaultView({
  address,
  local,
  balance,
  notes,
  amount,
  setAmount,
  busy,
  claim,
  deposit,
  spend,
  disconnect,
  exportBackup,
}: {
  address: string;
  local: boolean;
  balance: number;
  notes: Note[];
  amount: string;
  setAmount: (value: string) => void;
  busy: string;
  claim: () => void;
  deposit: () => void;
  spend: (note: Note) => void;
  disconnect: () => void;
  exportBackup: () => void;
}) {
  const available = fmt(
    notes.reduce((sum, note) => sum + BigInt(note.value), 0n),
  );
  return (
    <div className="columns">
      <section className="box">
        <div className="title">
          <h2>Public balance</h2>
          <Wallet />
        </div>
        <h1>
          ${money(balance)} <small>test USD</small>
        </h1>
        <p>
          Test credits only. Deposit amounts and wallet addresses are public.
        </p>
        <button className="secondary" disabled={!!busy} onClick={claim}>
          <Plus />
          Claim 10,000 test USD
        </button>
        <div className="inputBox">
          <span>$</span>
          <input
            type="number"
            aria-label="Deposit USD"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <button
          className="primary"
          disabled={
            !!busy ||
            !Number.isFinite(+amount) ||
            +amount < 0.000001 ||
            +amount > balance
          }
          onClick={deposit}
        >
          <ShieldCheck />
          Shield funds
        </button>
      </section>
      <section className="box shielded">
        <div className="title">
          <h2>Available shielded balance</h2>
          <EyeOff />
        </div>
        <h1>${money(available)}</h1>
        <p>
          One note covers each trade. Withdrawing reveals the amount to the
          public ledger.
        </p>
        {notes.map((note) => (
          <div className="line" key={commitment(note)}>
            <span>${money(fmt(note.value), 6)}</span>
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() => spend(note)}
            >
              Withdraw
            </button>
          </div>
        ))}
      </section>
      <section className="box wide">
        <div className="title">
          <h2>{local ? "Local Testnet wallet" : "Varial wallet"}</h2>
          <button className="textlink" disabled={!!busy} onClick={disconnect}>
            Lock vault
          </button>
        </div>
        <code>{address}</code>
        <p>
          Save a new encrypted backup after every trade. Clearing browser
          storage without a backup can lose your notes and local keys.
        </p>
        <div className="flex gap-3 flex-wrap">
          <button className="secondary" onClick={exportBackup}>
            <Download />
            Encrypted backup
          </button>
          <a
            className="secondary"
            href={"https://friendbot.stellar.org/?addr=" + address}
            target="_blank"
            rel="noreferrer"
          >
            Fund XLM <ExternalLink />
          </a>
        </div>
      </section>
    </div>
  );
}
