import { Search, Wallet, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Data } from "../market-data";
import { network } from "../network";
import { providers, type Provider } from "../vault/model";
import { tickers } from "../protocol";
import type { Dialog } from "./use-navigation";
import { Coin } from "./widgets";
import { money } from "./charts";

export type Login = "Unlock" | "Local" | Provider | "Restore";
export function Dialogs({
  modal,
  setModal,
  busy,
  data,
  select,
  onLogin,
  children,
}: {
  modal: Dialog;
  setModal: (next: Dialog) => void;
  busy: string;
  data: Data;
  select: (i: number) => void;
  // The content of a dialog about one trade.
  children?: ReactNode;
  onLogin: (kind: Login, pass: string, backup?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [provider, setProvider] = useState<Provider>("Varial");
  const [pass, setPass] = useState("");
  const [restored, setRestored] = useState("");
  const authenticate = (kind: Login) =>
    onLogin(kind, pass, kind === "Restore" ? restored : undefined);
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) setModal("");
      }}
    >
      <section
        className="box dialog"
        role="dialog"
        aria-modal="true"
        aria-label={modal}
      >
        <div className="title">
          <h2>{modal}</h2>
          <button
            className="icon"
            aria-label="Close dialog"
            disabled={!!busy}
            onClick={() => setModal("")}
          >
            <X />
          </button>
        </div>
        {modal === "Choose market" ? (
          <>
            <label className="search">
              <Search size={16} />
              <input
                autoFocus
                placeholder="Search markets"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <div className="scroll">
              {tickers.map(
                (s, i) =>
                  s.includes(query.toUpperCase()) &&
                  data.series[s] && (
                    <button
                      key={i}
                      className="line w-full"
                      onClick={() => select(i)}
                    >
                      <span className="flex items-center gap-3">
                        <Coin i={i} />
                        {s}/USD
                      </span>
                      ${money(data.series[s].at(-1)![1])}
                    </button>
                  ),
              )}
            </div>
          </>
        ) : children ? (
          children
        ) : (
          <>
            <p>
              Use a separate passphrase for this browser vault. Never enter a
              wallet seed phrase or private key. There is no reset.
            </p>
            <input
              className="password"
              autoFocus
              type="password"
              aria-label="Vault passphrase"
              placeholder="Passphrase · 10+ characters"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
            />
            {modal === "Restore backup" ? (
              <>
                <input
                  type="file"
                  accept=".option"
                  onChange={async (e) =>
                    setRestored((await e.target.files?.[0]?.text()) || "")
                  }
                />
                <button
                  className="primary"
                  disabled={!restored || !!busy}
                  onClick={() => authenticate("Restore")}
                >
                  Restore vault
                </button>
              </>
            ) : modal === "Unlock vault" ? (
              <>
                <button
                  className="primary"
                  disabled={!!busy}
                  onClick={() => authenticate("Unlock")}
                >
                  Unlock
                </button>
                <button
                  className="secondary"
                  onClick={() => setModal("Connect wallet")}
                >
                  Use another wallet
                </button>
              </>
            ) : (
              <>
                <button
                  className="primary"
                  disabled={!!busy}
                  onClick={() => authenticate("Local")}
                >
                  Create local wallet
                </button>
                <small>
                  No extension needed. A new wallet gets free {network.name}{" "}
                  XLM, exchanges it for USDC and deposits $1,000 into your
                  vault.
                </small>
                <label className="walletChoice">
                  Or use a Stellar wallet on {network.name}
                  <select
                    disabled={!!busy}
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as Provider)}
                  >
                    {providers.map((name) => (
                      <option key={name} value={name}>
                        {name === "Varial"
                          ? "Varial (formerly Freighter)"
                          : name}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() => authenticate(provider)}
                >
                  <Wallet />
                  Connect {provider}
                </button>
                <small>
                  {provider === "Albedo" || provider === "xBull"
                    ? "Set up your wallet first and allow pop-ups."
                    : "Enable the wallet extension."}{" "}
                  After connecting, deposit Testnet USDC in Vault.
                </small>
              </>
            )}
            <button
              className="textlink"
              disabled={!!busy}
              onClick={() =>
                setModal(
                  modal === "Restore backup"
                    ? "Connect wallet"
                    : "Restore backup",
                )
              }
            >
              {modal === "Restore backup"
                ? "Go back"
                : "Import encrypted backup"}
            </button>
          </>
        )}
      </section>
    </div>
  );
}
