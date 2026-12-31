import { useEffect, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Download,
  EyeOff,
  Plus,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { network } from "../network";
import { fmt, units } from "../protocol";
import { quoteSwap, type Balances } from "../vault/account";
import { money } from "./charts";

const isAmount = (value: string) => /^\d{1,10}(\.\d{0,6})?$/.test(value);

function Amount({
  label,
  unit,
  value,
  onChange,
  most,
}: {
  label: string;
  unit: ReactNode;
  value: string;
  onChange: (value: string) => void;
  most: bigint;
}) {
  return (
    <div className="inputBox">
      <span>{unit}</span>
      <input
        inputMode="decimal"
        aria-label={label}
        value={value}
        onChange={(e) => {
          if (e.target.value === "" || isAmount(e.target.value))
            onChange(e.target.value);
        }}
      />
      <button
        type="button"
        className="textlink"
        onClick={() => onChange(String(fmt(most > 0n ? most : 0n)))}
      >
        Max
      </button>
    </div>
  );
}

const within = (value: string, most: bigint) => {
  if (!isAmount(value)) return false;
  const amount = BigInt(units(value));
  return amount > 0n && amount <= most;
};

// What Stellar's own exchange pays for the amount in the field right now.
function useSwapQuote(xlm: string, enabled: boolean) {
  const [received, setReceived] = useState<bigint>();
  useEffect(() => {
    setReceived(undefined);
    if (!enabled) return;
    let active = true;
    const timer = setTimeout(() => {
      quoteSwap(BigInt(units(xlm))).then(
        (quote) => active && setReceived(quote.received),
        () => {},
      );
    }, 400);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [xlm, enabled]);
  return received;
}

const KEEP_XLM = BigInt(units(5));

export function VaultView({
  address,
  local,
  held,
  available,
  busy,
  createAccount,
  buyDollars,
  deposit,
  pay,
  disconnect,
  exportBackup,
}: {
  address: string;
  local: boolean;
  held: Balances;
  available: bigint;
  busy: string;
  createAccount: () => void;
  buyDollars: (xlm: string) => void;
  deposit: (amount: string) => void;
  pay: (amount: string, recipient: string) => void;
  disconnect: () => void;
  exportBackup: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [xlm, setXlm] = useState("");
  const [payout, setPayout] = useState("");
  const [recipient, setRecipient] = useState(address);
  const { usdc = 0n } = held;
  const spendable = (held.xlm ?? 0n) - KEEP_XLM;
  const canSwap = within(xlm, spendable);
  const received = useSwapQuote(xlm, canSwap);
  return (
    <div className="columns">
      <section className="box">
        <div className="title">
          <h2>Public balance</h2>
          <Wallet />
        </div>
        <h1>
          ${money(fmt(usdc), 2)} <small>USDC</small>
        </h1>
        <p>
          {money(fmt(held.xlm ?? 0n), 2)} XLM for fees and exchange. Everyone
          can see this balance and every deposit.
        </p>
        {held.xlm === undefined ? (
          network.friendbot && (
            <button
              className="secondary"
              disabled={!!busy}
              onClick={createAccount}
            >
              <Plus />
              Create the account with free XLM
            </button>
          )
        ) : (
          <>
            <div className="field">
              <div className="fieldLabel">
                Buy USDC with XLM
                {received !== undefined && (
                  <span>You get about ${money(fmt(received), 2)}</span>
                )}
              </div>
              <Amount
                label="XLM to exchange"
                unit="XLM"
                value={xlm}
                onChange={setXlm}
                most={spendable}
              />
            </div>
            <button
              className="secondary"
              disabled={!!busy || !canSwap}
              onClick={() => buyDollars(xlm)}
            >
              <RefreshCw />
              Exchange
            </button>
          </>
        )}
        <div className="field last">
          <div className="fieldLabel">Deposit into your vault</div>
          <Amount
            label="Deposit USDC"
            unit="$"
            value={amount}
            onChange={setAmount}
            most={usdc}
          />
        </div>
        <button
          className="primary"
          disabled={!!busy || !within(amount, usdc)}
          onClick={() => deposit(amount)}
        >
          <ShieldCheck />
          Deposit
        </button>
      </section>
      <section className="box shielded">
        <div className="title">
          <h2>Private balance</h2>
          <EyeOff />
        </div>
        <h1>
          ${money(fmt(available), 2)} <small>USDC</small>
        </h1>
        <p>
          Only you can see this. A withdrawal shows its amount and recipient,
          but not which deposit or trade it came from.
        </p>
        <div className="field">
          <label htmlFor="recipient">Withdraw to</label>
          <div className="inputBox">
            <input
              id="recipient"
              spellCheck={false}
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
            />
          </div>
        </div>
        <div className="field last">
          <div className="fieldLabel">Amount</div>
          <Amount
            label="Withdraw USDC"
            unit="$"
            value={payout}
            onChange={setPayout}
            most={available}
          />
        </div>
        <button
          className="primary"
          disabled={!!busy || !within(payout, available)}
          onClick={() => pay(payout, recipient)}
        >
          <ArrowUpRight />
          Withdraw
        </button>
      </section>
      <section className="box wide">
        <div className="title">
          <h2>{local ? "Local wallet" : "Varial wallet"}</h2>
          <button className="textlink" disabled={!!busy} onClick={disconnect}>
            Lock vault
          </button>
        </div>
        <code>{address}</code>
        <p>
          Save a new encrypted backup after every trade. Clearing browser
          storage without a backup can lose your money and local keys.
        </p>
        <button className="secondary" onClick={exportBackup}>
          <Download />
          Encrypted backup
        </button>
      </section>
    </div>
  );
}
