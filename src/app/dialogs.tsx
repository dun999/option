import { Search, Wallet, X } from "lucide-react";
import { useState } from "react";
import { fmt, tickers } from "../protocol";
import type { Data } from "../market-data";
import type { Offer } from "../vault/model";
import type { Dialog } from "./use-navigation";
import { countdown, TermsView } from "./terms-view";
import { Coin } from "./widgets";
import { money } from "./charts";

export type Login = "Unlock" | "Local" | "Varial" | "Restore";
export function Dialogs({
  modal,
  setModal,
  busy,
  data,
  time,
  select,
  offer,
  accept,
  onLogin,
}: {
  modal: Dialog;
  setModal: (next: Dialog) => void;
  busy: string;
  data: Data;
  time: number;
  select: (i: number) => void;
  offer?: Offer;
  accept: (reply: Offer) => void;
  onLogin: (kind: Login, pass: string, backup?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [pass, setPass] = useState("");
  const [restored, setRestored] = useState("");
  const firmFor = offer ? offer.terms.deadline - Math.floor(time / 1000) : 0;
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
        ) : modal === "Review offer" && offer ? (
          <>
            <TermsView terms={offer.terms} graph />
            <p>
              Check all terms before accepting. You can lose the full premium.{" "}
              {firmFor > 0
                ? `This price is firm for ${countdown(firmFor)}.`
                : "This offer has expired. Request a new one."}
            </p>
            <button
              disabled={!!busy || firmFor <= 0}
              className="primary"
              onClick={() => accept(offer)}
            >
              Accept and pay ${money(fmt(offer.terms.t[4]))}
            </button>
          </>
        ) : (
          <>
            <p>
              Protect your private notes and keys with a local passphrase. Keep
              it safe. There is no reset.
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
                  onClick={() => authenticate("Varial")}
                >
                  <Wallet />
                  Connect Varial
                </button>
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() => authenticate("Local")}
                >
                  Create local Testnet wallet
                </button>
                <small>
                  Varial was formerly called Freighter. A local wallet is funded
                  with test credits for you, which takes about 30 seconds.
                </small>
              </>
            )}
            <button
              className="textlink"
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
