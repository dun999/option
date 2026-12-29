"use client";
import { useState } from "react";
import {
  ArrowUpRight,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import deployment from "../deployment.json";
import { unpack } from "../privacy";
import { fmt, now, parseTrade, tickers } from "../protocol";
import { allowed, initialTicket, draftTerms, responseTicket } from "../ticket";
import type { Offer, RequestData } from "../vault/model";
import { prepareOpening, prepareQuote, openPosition } from "../vault/trades";
import { AppHeader } from "./app-header";
import { Dialogs } from "./dialogs";
import { Prism } from "./glass";
import { Landing } from "./landing";
import { Portfolio } from "./portfolio";
import { Quotes } from "./quotes";
import { summary, utc } from "./terms-view";
import { useMarketData } from "./use-market-data";
import { useNavigation } from "./use-navigation";
import { useTask } from "./use-task";
import { useVault } from "./use-vault";
import { VaultView } from "./vault-view";
import { Discover, Trade } from "./widgets";

export default function Option({ initial }: { initial: "Home" | "Discover" }) {
  const task = useTask();
  const { run, busy, setBusy, error, setError, toast, setToast } = task;
  const navigation = useNavigation(initial, busy, task.clearError);
  const { navigate, modal, setModal, tab } = navigation;
  const vault = useVault(task, navigation);
  const { state, connect } = vault;
  const { data, time, fresh } = useMarketData();
  const [ticket, setTicket] = useState(initialTicket);
  const [invitation, setInvitation] = useState<RequestData>();
  const [offer, setOffer] = useState<Offer>();
  const [code, setCode] = useState("");

  function newRequest() {
    setInvitation(undefined);
    navigate("Trade");
  }
  function select(i: number, examplePut?: boolean) {
    const mark = data.series[tickers[i]]?.at(-1)?.[1];
    if (!mark) return;
    const defaults =
      examplePut === undefined
        ? ticket
        : { ...initialTicket(), put: examplePut };
    setTicket({ ...defaults, i, strike: String(mark) });
    newRequest();
  }
  function goVault() {
    navigate("Vault");
    if (!state) connect();
  }
  function disconnect() {
    vault.lock();
    setOffer(undefined);
    setCode("");
    newRequest();
  }
  function action() {
    if (!state) return connect();
    const spot = data.series[tickers[ticket.i]]?.at(-1)?.[1];
    if (!fresh || !spot || !allowed(data, ticket.i, Date.now())) {
      setError("Price unavailable. Please retry after the next update.");
      return;
    }
    void run(
      invitation ? "Proving collateral" : "Encrypting request",
      async () => {
        const terms = draftTerms(ticket, spot, time, !!invitation);
        const outgoing = await prepareQuote(
          state,
          terms,
          invitation,
          vault.choose,
        );
        const label = (invitation ? "Offer · " : "Request · ") + summary(terms);
        const links = [{ label, code: outgoing.code }, ...state.links];
        const saved = await vault.save({ ...outgoing.state, links });
        setInvitation(undefined);
        setCode("");
        navigate("Private Quotes");
        setToast("Ready to share. Copy the code to your peer.");
        await vault.sync(saved.session);
      },
    );
  }
  const load = () =>
    run("Decrypting", async () => {
      if (!state) return;
      const message = await unpack(state, code);
      if ("req" in message) {
        const { market } = parseTrade(message.req.terms);
        const spot = data.series[tickers[market]]?.at(-1)?.[1];
        if (!spot) throw Error("Market unavailable");
        setTicket(responseTicket(message.req.terms, spot, time));
        setInvitation(message.req);
        navigate("Trade");
      } else {
        setOffer(message.offer);
        setModal("Review offer");
      }
    });

  const accept = (reply: Offer) =>
    run("Proving premium", async () => {
      if (!state) return;
      const { market, deadline } = parseTrade(reply.terms);
      if (deadline <= now() || !fresh || !allowed(data, market, Date.now()))
        throw Error("Expired quote or paused market");
      const deal = await prepareOpening(state, reply, vault.choose);
      const pending = { ...state, deals: [deal, ...state.deals] };
      await vault.save(pending);
      navigate("Portfolio");
      setBusy("Opening on Testnet");
      const opened = await openPosition(pending, deal);
      const saved = await vault.save(opened);
      setCode("");
      setOffer(undefined);
      await vault.sync(saved.session);
      setToast("Position opened");
    });
  if (tab === "Home")
    return (
      <Landing
        data={data}
        fresh={!!fresh}
        time={time}
        open={navigate}
        select={select}
      />
    );
  const refreshButton = (
    <button
      className="secondary"
      disabled={!!busy}
      onClick={() => run("Syncing", () => vault.sync())}
    >
      <RefreshCw />
      Sync
    </button>
  );
  return (
    <>
      <AppHeader
        tab={tab}
        navigate={navigate}
        address={state?.address}
        goVault={goVault}
      />
      <main className="terminal">
        {tab === "Trade" && invitation && (
          <div className="banner">
            Seller view · Buyer requested {summary(invitation.terms)} ·{" "}
            {fmt(invitation.terms.t[3])} units · {utc(invitation.terms.expiry)}.
            Check the quantity and expiry before sending. The entire funding
            note is reserved locally for up to 30 minutes.{" "}
            <button onClick={() => setInvitation(undefined)}>Cancel</button>
          </div>
        )}
        {tab === "Trade" && (
          <Trade
            data={data}
            ticket={ticket}
            fresh={fresh}
            time={time}
            update={(patch) =>
              setTicket((previous) => ({ ...previous, ...patch }))
            }
            pick={() => {
              setModal("Choose market");
            }}
            action={action}
            respond={!!invitation}
            busy={busy}
          />
        )}
        {tab === "Discover" && (
          <Discover data={data} time={time} fresh={!!fresh} select={select} />
        )}
        {!["Trade", "Discover"].includes(tab) && (
          <div className="screen">
            <div className="headline marketMast prism" key={tab}>
              <Prism />
              <div>
                <h1>{tab}</h1>
                <p className="lede">
                  {tab === "Vault"
                    ? "Manage test USD and back up your private notes."
                    : tab === "Portfolio"
                      ? "Track open positions, settlement and payouts."
                      : "Exchange encrypted requests and offers with a trading partner."}
                </p>
              </div>
              {state && refreshButton}
            </div>
            {!state ? (
              <section className="empty">
                <div className="lockSeal">
                  <LockKeyhole />
                </div>
                <h2>
                  {tab === "Vault"
                    ? "Open your vault"
                    : tab === "Portfolio"
                      ? "See your positions"
                      : "Open your inbox"}
                </h2>
                <p>Connect Freighter or create a local Testnet wallet.</p>
                <button className="primary" onClick={connect}>
                  Connect wallet
                </button>
              </section>
            ) : tab === "Vault" ? (
              <VaultView
                {...vault.controls}
                busy={busy}
                address={state.address}
                local={!!state.wallet}
                disconnect={disconnect}
              />
            ) : tab === "Portfolio" ? (
              <Portfolio
                deals={state.deals}
                time={time}
                busy={busy}
                newRequest={newRequest}
                retryOpen={vault.retryOpen}
                finish={vault.finish}
              />
            ) : (
              <Quotes
                links={state.links}
                code={code}
                setCode={setCode}
                busy={busy}
                load={load}
                newRequest={newRequest}
              />
            )}
          </div>
        )}
        <footer>
          <span>
            <ShieldCheck size={15} /> Stellar Testnet · Test assets only
          </span>
          <a
            href={"https://lab.stellar.org/r/testnet/contract/" + deployment.id}
            target="_blank"
            rel="noreferrer"
          >
            View contract <ArrowUpRight size={14} />
          </a>
        </footer>
      </main>
      {modal && (
        <Dialogs
          modal={modal}
          setModal={setModal}
          busy={busy}
          data={data}
          select={select}
          offer={offer}
          accept={accept}
          onLogin={vault.login}
        />
      )}
      {(error || busy || toast) && (
        <div role="status" className={"notice " + (error ? "error" : "")}>
          {busy && <RefreshCw className="animate-spin" size={15} />}{" "}
          {error || busy || toast}
          {!busy && (
            <button
              onClick={() => {
                setError("");
                setToast("");
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>
      )}
    </>
  );
}
