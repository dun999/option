"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { contractLink, network } from "../network";
import { unpack } from "../privacy";
import {
  fmt,
  now,
  other,
  parseTrade,
  stake,
  STATUS,
  tickers,
  tradeId,
  units,
  type Side,
  type Terms,
} from "../protocol";
import {
  allowed,
  draftTerms,
  estimatePremium,
  initialTicket,
  positionValue,
  responseTicket,
  spotStrike,
  type Ticket,
} from "../ticket";
import { findOpen } from "../vault/bids";
import { askDealers, isSameTrade } from "../vault/dealer-client";
import { askToLeave, bidToClose, bidToTakeOver } from "../vault/exits";
import type { Bid, Deal, Offer, Request, State } from "../vault/model";
import { askToOpen, quoteOpening } from "../vault/trades";
import { client } from "../vault/wallet";
import { AppHeader } from "./app-header";
import { Dialogs } from "./dialogs";
import { Prism } from "./glass";
import { Landing } from "./landing";
import { MakeBid, ReviewAnswers, type Reviewable } from "./offers";
import { Portfolio } from "./portfolio";
import { Quotes } from "./quotes";
import { summary, utc } from "./terms-view";
import { useDealers } from "./use-dealers";
import { useMarketData } from "./use-market-data";
import { useNavigation } from "./use-navigation";
import { useTask } from "./use-task";
import { useVault } from "./use-vault";
import { VaultView } from "./vault-view";
import { Discover, Trade, type Partner } from "./widgets";

const PERSON = "Your trading partner";
const BID_SECONDS = 1800;

export default function Option({ initial }: { initial: "Home" | "Discover" }) {
  const task = useTask();
  const { run, busy, setBusy, error, setError, toast, setToast } = task;
  const navigation = useNavigation(initial, busy, task.clearError);
  const { navigate, modal, setModal, tab } = navigation;
  const vault = useVault(task, navigation);
  const { state, connect } = vault;
  const { data, time, fresh } = useMarketData();
  const dealers = useDealers();
  const [choice, setChoice] = useState<Partner>("dealers");
  const [draft, setTicket] = useState(initialTicket);
  const strikeSet = useRef(false);
  // Somebody else's request, to open a trade or to leave one.
  const [invitation, setInvitation] = useState<Request>();
  const [leaving, setLeaving] = useState<Request>();
  const [review, setReview] = useState<Reviewable>();
  const [exitCode, setExitCode] = useState({ label: "", code: "" });
  const [code, setCode] = useState("");

  const partner = dealers.length && !invitation ? choice : "peer";
  const ticket: Ticket =
    partner === "dealers"
      ? { ...draft, premium: estimatePremium(draft, data, time) }
      : draft;

  // Start at the money once a live price arrives, unless the trader has
  // already chosen a strike.
  useEffect(() => {
    const spot = data.series[tickers[0]]?.at(-1)?.[1];
    if (!fresh || !spot || strikeSet.current) return;
    strikeSet.current = true;
    setTicket((previous) => ({ ...previous, strike: spotStrike(spot) }));
  }, [data, fresh]);
  function edit(patch: Partial<Ticket>) {
    if (patch.strike !== undefined) strikeSet.current = true;
    setTicket((previous) => ({ ...previous, ...patch }));
  }

  function newRequest() {
    setInvitation(undefined);
    navigate("Trade");
  }
  function select(i: number) {
    const mark = data.series[tickers[i]]?.at(-1)?.[1];
    if (!mark) return;
    edit({ i, strike: spotStrike(mark) });
    newRequest();
  }
  function goVault() {
    navigate("Vault");
    if (!state) connect();
  }
  function disconnect() {
    vault.lock();
    setReview(undefined);
    setLeaving(undefined);
    setCode("");
    newRequest();
  }
  const share = (next: State, label: string, code: string) =>
    vault.save({ ...next, links: [{ label, code }, ...next.links] });

  function action() {
    if (!state) return connect();
    const spot = data.series[tickers[ticket.i]]?.at(-1)?.[1];
    if (!fresh || !spot || !allowed(data, ticket.i, Date.now())) {
      setError("Price unavailable. Please retry after the next update.");
      return;
    }
    const { side } = ticket;
    if (partner === "dealers") {
      void askForQuotes(draftTerms(ticket, spot, time, false), side);
      return;
    }
    void run(
      invitation ? "Proving collateral" : "Encrypting request",
      async () => {
        const terms = draftTerms(ticket, spot, time, !!invitation);
        const outgoing = invitation
          ? await quoteOpening(
              client,
              vault.vaultState(),
              invitation,
              terms,
              vault.choose,
            )
          : await askToOpen(vault.vaultState(), terms, side);
        const label = (invitation ? "Offer · " : "Request · ") + summary(terms);
        await share(outgoing.state, label, outgoing.code);
        setInvitation(undefined);
        setCode("");
        navigate("Private Quotes");
        setToast("Ready to share. Copy the code to your partner.");
        await vault.sync();
      },
    );
  }

  // Every dealer sees the same request. Show whatever each one answers.
  async function collect(request: string) {
    const opened = [];
    const none = [];
    for (const { dealer, code, error } of await askDealers(request)) {
      const message =
        code && (await unpack(vault.vaultState(), code).catch(() => undefined));
      if (message && "reply" in message)
        opened.push({ from: dealer, id: message.id, reply: message.reply });
      else none.push({ from: dealer, reason: error });
    }
    return { opened, none };
  }
  const askForQuotes = (terms: Terms, side: Side) =>
    run("Checking your balance", async () => {
      await vault.choose(stake(terms, side));
      const asked = await askToOpen(vault.vaultState(), terms, side);
      await vault.save(asked.state);
      setBusy("The dealers are pricing and proving");
      const { opened, none } = await collect(asked.code);
      const answers = opened.flatMap(({ from, reply }) => {
        if (reply.kind === "open" && isSameTrade(terms, reply.terms))
          return [{ from, reply }];
        none.push({ from, reason: "It changed the trade." });
        return [];
      });
      if (!answers.length)
        throw Error(none.map(({ from, reason }) => `${from}: ${reason}`)[0]);
      // The buyer wants the lowest premium and the seller the highest.
      const premium = (reply: Offer) => fmt(reply.terms.t[4]);
      answers.sort(
        (a, b) => (premium(a.reply) - premium(b.reply)) * (side === 0 ? 1 : -1),
      );
      setReview({ kind: "open", answers, none });
      setModal("Review offer");
    });
  const sell = (deal: Deal) =>
    run("Asking the dealers for a price", async () => {
      const asked = await askToLeave(vault.vaultState(), deal);
      await vault.save(asked.state);
      setExitCode({
        label: "Leave · " + summary(deal.terms),
        code: asked.code,
      });
      const { opened, none } = dealers.length
        ? await collect(asked.code)
        : { opened: [], none: [] };
      const answers = opened.flatMap(({ from, id, reply }) =>
        reply.kind === "exit" ? [{ from, id, reply }] : [],
      );
      answers.sort((a, b) => fmt(b.reply.price) - fmt(a.reply.price));
      setReview({ kind: "exit", answers, none });
      setModal("Leave early");
    });
  const askSomeone = () =>
    run("Saving the code", async () => {
      await share(vault.vaultState(), exitCode.label, exitCode.code);
      navigate("Private Quotes");
      setToast("Ready to share. Copy the code to your partner.");
    });

  const load = () =>
    run("Decrypting", async () => {
      const message = await unpack(vault.vaultState(), code);
      if ("reply" in message) {
        const { id, reply } = message;
        setReview(
          reply.kind === "open"
            ? { kind: "open", answers: [{ from: PERSON, reply }], none: [] }
            : {
                kind: "exit",
                answers: [{ from: PERSON, id, reply }],
                none: [],
              },
        );
        setModal("Review offer");
        return;
      }
      const { request } = message;
      const { market } = parseTrade(request.terms);
      if (request.kind === "exit") {
        const status = await client.ledger.status(tradeId(request.terms));
        if (status !== STATUS.open)
          throw Error("This position is no longer open.");
        // Holding the other side decides what kind of bid this can be.
        await vault.sync();
        setLeaving(request);
        setModal("Make a bid");
        return;
      }
      const spot = data.series[tickers[market]]?.at(-1)?.[1];
      if (!spot) throw Error("This market has no live price. Retry shortly.");
      strikeSet.current = true;
      setTicket(responseTicket(request, spot, time));
      setInvitation(request);
      navigate("Trade");
    });
  const bid = (request: Request, price: string) =>
    run("Proving your bid", async () => {
      const { terms, side } = request;
      const until = Math.min(now() + BID_SECONDS, terms.expiry - 60);
      if (until <= now()) throw Error("This position is about to expire.");
      const current = vault.vaultState();
      const answer = findOpen(current, terms, other(side))
        ? await bidToClose(client, current, request, units(price), until)
        : await bidToTakeOver(
            client,
            vault.vaultState(),
            request,
            units(price),
            until,
            vault.choose,
          );
      await share(answer.state, "Bid · " + summary(terms), answer.code);
      setLeaving(undefined);
      setCode("");
      navigate("Private Quotes");
      setToast("Ready to share. Copy the code to your partner.");
    });

  const accept = (reply: Offer) =>
    run("Proving your payment", async () => {
      const { market, deadline } = parseTrade(reply.terms);
      if (deadline <= now())
        throw Error("This offer has expired. Request a new one.");
      if (!fresh || !allowed(data, market, Date.now()))
        throw Error("This market has no recent price. Retry shortly.");
      await vault.accept(reply);
      setCode("");
      setReview(undefined);
    });
  const leave = (id: string, reply: Bid) =>
    run("Proving your consent", async () => {
      if (reply.until <= now())
        throw Error("This bid has expired. Request a new one.");
      await vault.leave(id, reply);
      setCode("");
      setReview(undefined);
      navigate("Portfolio");
    });

  function dialog() {
    if (modal === "Make a bid" && leaving && state) {
      const { terms, side } = leaving;
      return (
        <MakeBid
          asked={leaving}
          holdsOther={!!findOpen(state, terms, other(side))}
          worth={positionValue(terms, side, data, time)}
          busy={busy}
          send={(price) => bid(leaving, price)}
        />
      );
    }
    if ((modal !== "Review offer" && modal !== "Leave early") || !review)
      return undefined;
    return (
      <>
        {review.answers.length > 0 ? (
          <ReviewAnswers
            review={review}
            time={time}
            busy={busy}
            accept={accept}
            leave={leave}
          />
        ) : (
          <>
            <p>No dealer made a bid right now.</p>
            {review.none.map(({ from, reason }) => (
              <small key={from}>
                {from}: {reason}
              </small>
            ))}
          </>
        )}
        {modal === "Leave early" && (
          <button className="secondary" disabled={!!busy} onClick={askSomeone}>
            Ask someone I know instead
          </button>
        )}
      </>
    );
  }

  if (tab === "Home")
    return (
      <Landing
        data={data}
        fresh={fresh}
        time={time}
        open={navigate}
        start={(example) => {
          strikeSet.current = true;
          setTicket(example);
          newRequest();
        }}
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
            {invitation.side === 0 ? "A buyer" : "A seller"} asks for a price ·{" "}
            {summary(invitation.terms)} · {fmt(invitation.terms.t[3])} units ·{" "}
            {utc(invitation.terms.expiry)}. Check the quantity and expiry before
            sending. The money behind your offer is reserved for up to 30
            minutes.{" "}
            <button onClick={() => setInvitation(undefined)}>Cancel</button>
          </div>
        )}
        {tab === "Trade" && (
          <Trade
            data={data}
            ticket={ticket}
            fresh={fresh}
            time={time}
            update={edit}
            dealers={dealers}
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
          <Discover data={data} time={time} fresh={fresh} select={select} />
        )}
        {!["Trade", "Discover"].includes(tab) && (
          <div className="screen">
            <div className="headline marketMast prism" key={tab}>
              <Prism />
              <div>
                <h1>{tab}</h1>
                <p className="lede">
                  {tab === "Vault"
                    ? "Hold USDC privately, and back up your keys."
                    : tab === "Portfolio"
                      ? "Track open positions, leave them early and collect payouts."
                      : "Trade with someone you know through encrypted codes."}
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
                <p>Connect a Stellar wallet or create a local wallet.</p>
                <button className="primary" onClick={connect}>
                  Connect wallet
                </button>
              </section>
            ) : tab === "Vault" ? (
              <VaultView
                {...vault.controls}
                busy={busy}
                address={state.address}
                walletName={
                  state.wallet ? "Local" : (state.provider ?? "Varial")
                }
                disconnect={disconnect}
              />
            ) : tab === "Portfolio" ? (
              <Portfolio
                deals={state.deals}
                data={data}
                time={time}
                busy={busy}
                newRequest={newRequest}
                retryOpen={vault.retryOpen}
                sell={sell}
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
            <ShieldCheck size={15} /> Stellar {network.name} · USDC
          </span>
          <a href={contractLink} target="_blank" rel="noreferrer">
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
          onLogin={vault.login}
        >
          {dialog()}
        </Dialogs>
      )}
      {(error || busy || toast) && (
        <div role="status" className={"notice " + (error ? "error" : "")}>
          {busy && <RefreshCw className="animate-spin" size={15} />}{" "}
          {vault.prompt
            ? "Waiting for wallet approval"
            : error || busy || toast}
          {vault.prompt && (
            <button onClick={() => vault.prompt?.abort()}>Cancel</button>
          )}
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
