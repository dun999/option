"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import deployment from "../deployment.json";
import { unpack } from "../privacy";
import { fmt, now, parseTrade, tickers, type Terms } from "../protocol";
import {
  allowed,
  initialTicket,
  draftTerms,
  estimatePremium,
  responseTicket,
  spotStrike,
  type Ticket,
} from "../ticket";
import { askDealer, isSameTrade } from "../vault/dealer-client";
import type { Offer, RequestData } from "../vault/model";
import { prepareOpening, prepareQuote, openPosition } from "../vault/trades";
import { client } from "../vault/wallet";
import { AppHeader } from "./app-header";
import { Dialogs } from "./dialogs";
import { Prism } from "./glass";
import { Landing } from "./landing";
import { Portfolio } from "./portfolio";
import { Quotes } from "./quotes";
import { summary, utc } from "./terms-view";
import { useDealer } from "./use-dealer";
import { useMarketData } from "./use-market-data";
import { useNavigation } from "./use-navigation";
import { useTask } from "./use-task";
import { useVault } from "./use-vault";
import { VaultView } from "./vault-view";
import { Discover, Trade, type Partner } from "./widgets";

export default function Option({ initial }: { initial: "Home" | "Discover" }) {
  const task = useTask();
  const { run, busy, setBusy, error, setError, toast, setToast } = task;
  const navigation = useNavigation(initial, busy, task.clearError);
  const { navigate, modal, setModal, tab } = navigation;
  const vault = useVault(task, navigation);
  const { state, connect } = vault;
  const { data, time, fresh } = useMarketData();
  const dealer = useDealer();
  const [choice, setChoice] = useState<Partner>("dealer");
  const [draft, setTicket] = useState(initialTicket);
  const edited = useRef(false);
  const [invitation, setInvitation] = useState<RequestData>();
  const [offer, setOffer] = useState<Offer>();
  const [code, setCode] = useState("");

  const partner = dealer && !invitation ? choice : "peer";
  const points = data.series[tickers[draft.i]] ?? [];
  const ticket: Ticket =
    partner === "dealer"
      ? { ...draft, premium: estimatePremium(draft, points, time) }
      : draft;

  // Start at the money once a live price arrives, unless the trader has
  // already chosen a strike.
  useEffect(() => {
    const spot = data.series[tickers[0]]?.at(-1)?.[1];
    if (!fresh || !spot || edited.current) return;
    edited.current = true;
    setTicket((previous) => ({ ...previous, strike: spotStrike(spot) }));
  }, [data, fresh]);
  function update(patch: Partial<Ticket>) {
    edited.current = true;
    setTicket((previous) => ({ ...previous, ...patch }));
  }

  function newRequest() {
    setInvitation(undefined);
    navigate("Trade");
  }
  function select(i: number, examplePut?: boolean) {
    const mark = data.series[tickers[i]]?.at(-1)?.[1];
    if (!mark) return;
    const defaults =
      examplePut === undefined
        ? draft
        : { ...initialTicket(), put: examplePut };
    edited.current = true;
    setTicket({ ...defaults, i, strike: spotStrike(mark) });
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
    if (partner === "dealer") {
      void quoteFromDealer(draftTerms(ticket, spot, time, false));
      return;
    }
    void run(
      invitation ? "Proving collateral" : "Encrypting request",
      async () => {
        const terms = draftTerms(ticket, spot, time, !!invitation);
        const outgoing = await prepareQuote(
          client,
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
  const quoteFromDealer = (terms: Terms) =>
    run("Checking your balance", async () => {
      if (!state) return;
      await vault.choose(terms.t[4]);
      const request = await prepareQuote(
        client,
        state,
        terms,
        undefined,
        vault.choose,
      );
      const saved = await vault.save(request.state);
      setBusy("The dealer is pricing and proving");
      const reply = await askDealer(request.code);
      const message = await unpack(saved.session.v, reply);
      if (!("offer" in message) || !isSameTrade(terms, message.offer.terms))
        throw Error("The dealer changed the trade. Nothing was sent.");
      setOffer(message.offer);
      setModal("Review offer");
    });
  const load = () =>
    run("Decrypting", async () => {
      if (!state) return;
      const message = await unpack(state, code);
      if ("req" in message) {
        const { market } = parseTrade(message.req.terms);
        const spot = data.series[tickers[market]]?.at(-1)?.[1];
        if (!spot) throw Error("Market unavailable");
        edited.current = true;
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
      if (deadline <= now())
        throw Error("This offer has expired. Request a new one.");
      if (!fresh || !allowed(data, market, Date.now()))
        throw Error("This market has no recent price. Retry shortly.");
      const deal = await prepareOpening(client, state, reply, vault.choose);
      const pending = { ...state, deals: [deal, ...state.deals] };
      await vault.save(pending);
      navigate("Portfolio");
      setBusy("Opening on Testnet");
      const opened = await openPosition(client, pending, deal);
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
            update={update}
            dealer={dealer}
            partner={partner}
            setPartner={setChoice}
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
                openVault={() => navigate("Vault")}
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
          time={time}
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
