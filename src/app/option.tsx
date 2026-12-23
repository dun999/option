"use client";
import { useState, useEffect } from "react";
import {
  ArrowUpRight,
  Wallet,
  LockKeyhole,
  Check,
  Search,
  X,
  Copy,
  RefreshCw,
  ShieldCheck,
  ArrowRight,
  Download,
  EyeOff,
  Plus,
  Inbox,
  ExternalLink,
  ChartNoAxesCombined,
  ArrowRightLeft,
  MessagesSquare,
  BriefcaseBusiness,
  Vault,
} from "lucide-react";
import {
  Discover,
  Trade,
  Coin,
  allowed,
  expiration,
  type Ticket,
} from "./widgets";
import { money, Payoff } from "./charts";
import { Appearance, Brand, Landing, Network } from "./landing";
import history from "../history.json";
import deployment from "../deployment.json";
const { id } = deployment;
import type { Data } from "../markets";
import {
  outcome,
  tickers,
  now,
  units,
  fmt,
  random,
  key,
  tradeId,
  newNote,
  exit,
  fund,
  settle,
  commitment,
  type Note,
  type Terms,
} from "../protocol";
import { calls, read } from "../chain";
import * as priv from "../privacy";
const routes: Record<string, string> = {
  Home: "",
  Discover: "markets",
  Trade: "trade",
  "Private Quotes": "quotes",
  Portfolio: "portfolio",
  Vault: "vault",
};
const tabs = ["Discover", "Trade", "Private Quotes", "Portfolio", "Vault"];
const short = (s: string) => s.slice(0, 5) + "…" + s.slice(-5);
const utc = (s: number) =>
  new Date(s * 1000).toUTCString().slice(5, 22) + " UTC";
function download(value: string, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([value], { type: "application/octet-stream" }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 500);
}
function summary({ t }: Terms) {
  return (
    tickers[+t[0]] +
    "/USD · " +
    (+t[1] ? "Put" : "Call") +
    " · $" +
    money(fmt(t[2]))
  );
}
function TermsView({
  terms,
  graph = false,
}: {
  terms: Terms;
  graph?: boolean;
}) {
  const { t, expiry } = terms;
  return (
    <div className="order">
      <h2 className="orderTitle">
        <Coin i={+t[0]} />
        {summary(terms)}
      </h2>
      <p>
        {fmt(t[3])} {tickers[+t[0]]} · Expires {utc(expiry)}
      </p>
      <p>
        Premium ${money(fmt(t[4]))} · Cap ${money(fmt(t[5]))}
      </p>
      {graph && (
        <Payoff
          strike={fmt(t[2])}
          qty={fmt(t[3])}
          premium={fmt(t[4])}
          cap={fmt(t[5])}
          put={t[1] === "1"}
        />
      )}
    </div>
  );
}
function Message({ code }: { code: string }) {
  const [ok, S] = useState(false);
  return (
    <button
      className="secondary"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code);
          S(true);
          setTimeout(() => S(false), 2000);
        } catch {
          window.prompt("Copy this code", code);
        }
      }}
    >
      {ok ? <Check /> : <Copy />}
      {ok ? "Copied" : "Copy code"}
    </button>
  );
}
export default function Option({ initial }: { initial: "Home" | "Discover" }) {
  const [tab, T] = useState<string>(initial),
    [modal, M] = useState(""),
    [err, E] = useState(""),
    [busy, B] = useState(""),
    [toast, A] = useState("");
  const [time, H] = useState(history.series.BTC.at(-1)![0]),
    [data, D] = useState<Data>(history as unknown as Data),
    [fresh, F] = useState(false);
  const [ticket, U] = useState<Ticket>({
    i: 0,
    put: false,
    term: 168,
    strike: "45000",
    exposure: "1000",
    premium: "100",
    cap: "500",
  });
  const [session, S] = useState<priv.Session>(),
    v = session?.v;
  const [pass, P] = useState(""),
    [amount, V] = useState("1000"),
    [balance, L] = useState(0),
    [notes, N] = useState<Note[]>([]),
    [code, C] = useState(""),
    [restored, R] = useState("");
  const [req, J] = useState<priv.RequestData>(),
    [offer, O] = useState<priv.Offer>(),
    [q, Q] = useState("");
  const update = (x: Partial<Ticket>) => U((t) => ({ ...t, ...x }));
  const select = (i: number, examplePut?: boolean) => {
    const mark = data.series[tickers[i]]?.at(-1)?.[1];
    if (!mark) return;
    update({
      i,
      strike: String(mark),
      ...(examplePut === undefined
        ? {}
        : {
            put: examplePut,
            term: 168,
            exposure: "1000",
            premium: "100",
            cap: "500",
          }),
    });
    M("");
    J(undefined);
    navigate("Trade");
  };
  const navigate = (s: string) => {
    const url =
      s === "Home"
        ? "/"
        : s === "Discover"
          ? "/market"
          : "/market#" + routes[s];
    if (url !== location.pathname + location.search + location.hash)
      window.history.pushState(null, "", url);
    T(s);
    M("");
    E("");
    window.scrollTo(0, 0);
  };
  useEffect(() => {
    const route = () => {
      const section =
        (location.hash &&
          Object.entries(routes).find(
            ([, name]) => name === location.hash.slice(1),
          )?.[0]) ||
        (location.pathname === "/market" ? "Discover" : "Home");
      T(section);
      M("");
      E("");
      window.scrollTo(0, 0);
    };
    route();
    window.addEventListener("popstate", route);
    window.addEventListener("hashchange", route);
    return () => {
      window.removeEventListener("popstate", route);
      window.removeEventListener("hashchange", route);
    };
  }, []);
  useEffect(() => {
    const tick = () => H(Date.now());
    const refresh = () =>
      fetch("/api/markets")
        .then((r) => r.json())
        .then((d) => {
          if (d.series?.BTC?.length) {
            D((last) => ({ ...d, series: { ...last.series, ...d.series } }));
            F(true);
          } else F(false);
        })
        .catch(() => F(false));
    tick();
    refresh();
    const clock = setInterval(tick, 1000),
      prices = setInterval(refresh, 60000);
    return () => {
      clearInterval(clock);
      clearInterval(prices);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => A(""), 5000);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) M("");
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [busy]);
  const run = async (label: string, fn: () => Promise<void>) => {
    if (busy) return;
    B(label);
    E("");
    A("");
    try {
      await fn();
    } catch (e: any) {
      E(
        e?.message?.startsWith("Simulation")
          ? "Contract rejected this action. Check your funds, quote deadline and vault status."
          : String(e?.message || "Unable to complete this action").slice(
              0,
              180,
            ),
      );
    } finally {
      B("");
    }
  };
  const save = async (s = session!) => {
    await priv.persist(s);
    S({ ...s });
  };
  async function sync(s = session!) {
    const list = await priv.sync(s.v);
    N(list);
    L(fmt(String(await read(calls.balance(s.v.address)))));
    await save(s);
  }
  const connect = () => {
    P("");
    R("");
    M(priv.hasVault() ? "Unlock vault" : "Connect wallet");
  };
  const authenticate = (kind: string) =>
    run("Opening vault", async () => {
      const s =
        kind === "Unlock" || kind === "Restore"
          ? await priv.restore(pass, restored)
          : await priv.create(pass, kind === "Local");
      if (
        priv.hasVault() &&
        kind !== "Unlock" &&
        !confirm(
          "Replace the encrypted local vault? Keep a backup of the current vault first.",
        )
      )
        return;
      await save(s);
      M("");
      P("");
      R("");
      if (kind === "Local") {
        B("Funding Testnet wallet");
        const r = await fetch(
          "https://friendbot.stellar.org/?addr=" + s.v.address,
        );
        if (!r.ok)
          throw Error("Friendbot unavailable. Retry XLM funding in Vault.");
      }
      await sync(s);
      A("Vault unlocked");
    });
  const goVault = () => {
    navigate("Vault");
    if (!v) connect();
  };
  const available = notes.reduce((s, n) => s + fmt(n.value), 0);
  async function choose(min: string) {
    const current = await priv.sync(v!);
    const n = current
      .filter((n) => BigInt(n.value) >= BigInt(min))
      .sort((a, b) => +a.value - +b.value)[0];
    if (!n) {
      navigate("Vault");
      throw Error(
        "Shield a single note of at least $" +
          money(fmt(min)) +
          " to cover this trade.",
      );
    }
    return n;
  }
  const action = () => {
    if (!v) return connect();
    if (!fresh || !allowed(data, ticket.i, Date.now()))
      return E("Price unavailable. Please retry after the next update.");
    run(req ? "Proving collateral" : "Encrypting request", async () => {
      const { i, term, strike, exposure, premium, cap, put } = ticket;
      const spot = data.series[tickers[i]].at(-1)![1];
      const expiry = expiration(i, term, time);
      const t = [
        String(i),
        String(+put),
        units(+strike),
        units(+exposure / spot),
        units(+premium),
        units(+cap),
        "0",
        "0",
        random(),
      ];
      const terms = {
        t,
        expiry,
        deadline: Math.min(now() + 1800, expiry - 60),
      };
      let msg = "";
      if (req) {
        if (now() >= req.terms.deadline) throw Error("Request expired");
        const secret = random();
        t[6] = req.terms.t[6];
        t[7] = key(secret);
        const n = await choose(t[5]);
        const { proof, change } = await fund(
          priv.prove,
          terms,
          1,
          n,
          await priv.recent(),
        );
        msg = await priv.offer(req, { terms, proof });
        v.deals.unshift({
          terms,
          secret,
          change,
          input: n,
          status: 0,
          side: 1,
        });
      } else msg = await priv.request(v, terms);
      v.links.unshift({
        label: (req ? "Offer · " : "Request · ") + summary(terms),
        code: msg,
      });
      await save();
      J(undefined);
      C("");
      navigate("Private Quotes");
      A("Ready to share. Copy the code to your peer.");
      await sync();
    });
  };
  const load = () =>
    run("Decrypting", async () => {
      const dataIn = await priv.unpack(v!, code);
      if (dataIn.req) {
        const { t, expiry } = dataIn.req.terms;
        const i = +t[0],
          price = data.series[tickers[i]]?.at(-1)?.[1];
        if (!price) throw Error("Market unavailable");
        const term = [1, 4, 24, 168, 720].sort(
          (a, b) =>
            Math.abs(expiration(i, a, time) - expiry) -
            Math.abs(expiration(i, b, time) - expiry),
        )[0];
        U({
          i,
          term,
          put: !!+t[1],
          strike: String(fmt(t[2])),
          premium: String(fmt(t[4])),
          cap: String(fmt(t[5])),
          exposure: String(+(price * fmt(t[3])).toFixed(6)),
        });
        J(dataIn.req);
        navigate("Trade");
      } else {
        O(dataIn.offer);
        M("Review offer");
      }
    });
  const accept = () =>
    run("Proving premium", async () => {
      const { terms, proof: seller } = offer!;
      if (v!.deals.some((d) => tradeId(d.terms) === tradeId(terms)))
        throw Error("Already saved. Check Portfolio and sync before retrying.");
      if (
        terms.deadline <= now() ||
        !fresh ||
        !allowed(data, +terms.t[0], time)
      )
        throw Error("Expired quote or paused market");
      const n = await choose(terms.t[4]);
      const { change, proof } = await fund(
        priv.prove,
        terms,
        0,
        n,
        await priv.recent(),
      );
      const deal: priv.Deal = {
        terms,
        side: 0,
        secret: v!.requests[terms.t[6]].secret,
        change,
        input: n,
        status: 0,
        retry: [proof, seller],
      };
      v!.deals.unshift(deal);
      await save();
      navigate("Portfolio");
      B("Opening on Testnet");
      deal.hash = await priv.relay("open", proof, seller);
      await save();
      C("");
      O(undefined);
      navigate("Portfolio");
      await sync();
      A("Position opened");
    });
  const finish = (d: priv.Deal) =>
    run("Checking expiry", async () => {
      const e = d.terms.expiry,
        i = +d.terms.t[0];
      let prices = (await read(calls.batch(e))).map(String);
      if (BigInt(prices[i]) >= 1n << 60n) {
        await priv.relay("sample", e);
        prices = (await read(calls.batch(e))).map(String);
      }
      B("Proving settlement");
      const proof = await settle(priv.prove, d.terms, prices);
      await priv.relay("settle", proof);
      await sync();
      A("Settlement confirmed");
    });
  const spend = (n: Note) =>
    run("Proving withdrawal", async () => {
      const p = await exit(
        priv.prove,
        n,
        await priv.recent(),
        priv.recipient(v!),
      );
      await priv.relay("withdraw", v!.address, p);
      await sync();
      A("Returned to public test USD balance");
    });
  function disconnect() {
    S(undefined);
    J(undefined);
    O(undefined);
    N([]);
    L(0);
    C("");
    P("");
    R("");
    navigate("Trade");
  }
  const retryOpen = (deal: priv.Deal) =>
    run("Retrying submission", async () => {
      if (!deal.retry || deal.terms.deadline <= now())
        throw Error("Quote expired");
      if ((await read(calls.status(tradeId(deal.terms)))) === 0)
        deal.hash = await priv.relay("open", ...deal.retry);
      await sync();
    });
  if (tab === "Home")
    return (
      <Landing
        data={data}
        fresh={fresh}
        time={time}
        open={navigate}
        select={select}
      />
    );
  const icons = [
    ChartNoAxesCombined,
    ArrowRightLeft,
    MessagesSquare,
    BriefcaseBusiness,
    Vault,
  ];
  const refreshButton = (
    <button
      className="secondary"
      disabled={!!busy}
      onClick={() => run("Syncing", () => sync())}
    >
      <RefreshCw />
      Sync
    </button>
  );
  return (
    <>
      <header className="appheader">
        <div className="headerInner">
          <Brand go={() => navigate("Home")} />
          <nav aria-label="App" className="appnav">
            {tabs.map((t, index) => {
              const Icon = icons[index];
              return (
                <button
                  className={tab === t ? "active" : ""}
                  key={t}
                  onClick={() => navigate(t)}
                >
                  <Icon size={20} />
                  <span>
                    {t === "Discover" ? (
                      "Markets"
                    ) : t === "Private Quotes" ? (
                      <>
                        <span className="longLabel">Private </span>Quotes
                      </>
                    ) : (
                      t
                    )}
                  </span>
                </button>
              );
            })}
          </nav>
          <div className="tools">
            <Network />
            <Appearance />
            <button className="walletButton" onClick={goVault}>
              <Wallet size={17} />
              {v ? short(v.address) : "Connect wallet"}
            </button>
          </div>
        </div>
      </header>
      <main className="terminal">
        {tab === "Trade" && req && (
          <div className="banner">
            Seller view · Buyer requested {summary(req.terms)} ·{" "}
            {fmt(req.terms.t[3])} units · {utc(req.terms.expiry)}. Check the
            quantity and expiry before sending. The entire funding note is
            reserved locally for up to 30 minutes.{" "}
            <button onClick={() => J(undefined)}>Cancel</button>
          </div>
        )}
        {tab === "Trade" && (
          <Trade
            data={data}
            ticket={ticket}
            fresh={fresh}
            time={time}
            update={update}
            pick={() => {
              Q("");
              M("Choose market");
            }}
            action={action}
            respond={!!req}
            busy={busy}
          />
        )}
        {tab === "Discover" && (
          <Discover data={data} time={time} fresh={fresh} select={select} />
        )}
        {!["Trade", "Discover"].includes(tab) && (
          <div className="screen">
            <div className="headline marketMast prism">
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
              {v && refreshButton}
            </div>
            {!v ? (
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
            ) : (
              <>
                {tab === "Vault" && (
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
                        Test credits only. Deposit amounts and wallet addresses
                        are public.
                      </p>
                      <button
                        className="secondary"
                        disabled={!!busy}
                        onClick={() =>
                          run("Claiming test USD", async () => {
                            await priv.walletSend(v);
                            await sync();
                          })
                        }
                      >
                        <Plus />
                        Claim 10,000 test USD
                      </button>
                      <div className="inputBox">
                        <span>$</span>
                        <input
                          type="number"
                          aria-label="Deposit USD"
                          value={amount}
                          onChange={(e) => V(e.target.value)}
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
                        onClick={() =>
                          run("Shielding funds", async () => {
                            const n = newNote(units(+amount));
                            v.notes.push(n);
                            await save();
                            await priv.walletSend(v, n);
                            await sync();
                            A("Shielded note received");
                          })
                        }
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
                        One note covers each trade. Withdrawing reveals the
                        amount to the public ledger.
                      </p>
                      {notes.map((n) => (
                        <div className="line" key={n.secret}>
                          <span>${money(fmt(n.value), 6)}</span>
                          <button
                            className="secondary"
                            disabled={!!busy}
                            onClick={() => spend(n)}
                          >
                            Withdraw
                          </button>
                        </div>
                      ))}
                    </section>
                    <section className="box wide">
                      <div className="title">
                        <h2>
                          {v.wallet ? "Local Testnet wallet" : "Freighter"}
                        </h2>
                        <button
                          className="textlink"
                          disabled={!!busy}
                          onClick={disconnect}
                        >
                          Lock vault
                        </button>
                      </div>
                      <code>{v.address}</code>
                      <p>
                        Save a new encrypted backup after every trade. Clearing
                        browser storage without a backup can lose your notes and
                        local keys.
                      </p>
                      <div className="flex gap-3 flex-wrap">
                        <button
                          className="secondary"
                          onClick={() =>
                            run("Exporting", async () =>
                              download(
                                await priv.backup(session!),
                                short(v.address) + ".option",
                              ),
                            )
                          }
                        >
                          <Download />
                          Encrypted backup
                        </button>
                        <a
                          className="secondary"
                          href={
                            "https://friendbot.stellar.org/?addr=" + v.address
                          }
                          target="_blank"
                          rel="noreferrer"
                        >
                          Fund XLM <ExternalLink />
                        </a>
                      </div>
                    </section>
                  </div>
                )}
                {tab === "Private Quotes" && (
                  <div className="columns">
                    <section className="box">
                      <h2>Open an invitation</h2>
                      <p>
                        Paste a request to respond as a seller, or a seller’s
                        reply to review their terms.
                      </p>
                      <textarea
                        placeholder="Paste private code"
                        value={code}
                        onChange={(e) => C(e.target.value)}
                      />
                      <button
                        className="primary"
                        onClick={load}
                        disabled={!code || !!busy}
                      >
                        Open code <ArrowRight />
                      </button>
                    </section>
                    <section className="box">
                      <div className="title">
                        <h2>Outbox</h2>
                        <button
                          className="textlink"
                          onClick={() => navigate("Trade")}
                        >
                          New request
                        </button>
                      </div>
                      <p>
                        Send codes over a trusted channel. Anyone with a request
                        code can read the request. Replies are encrypted to the
                        buyer.
                      </p>
                      {v.links.map(({ label, code }, i) => (
                        <div className="line" key={i}>
                          <span>{label}</span>
                          <Message code={code} />
                        </div>
                      ))}
                    </section>
                  </div>
                )}
                {tab === "Portfolio" &&
                  (!v.deals.length ? (
                    <section className="empty">
                      <Inbox />
                      <h2>No positions yet</h2>
                      <button
                        className="primary"
                        onClick={() => navigate("Trade")}
                      >
                        Request a quote
                      </button>
                    </section>
                  ) : (
                    <div className="columns">
                      {v.deals.map((d, j) => (
                        <section key={j} className="box">
                          <div className="title">
                            <span>{d.side ? "Seller" : "Buyer"}</span>
                            <b className="green">
                              {d.status === 2
                                ? d.price === "0"
                                  ? "Refunded"
                                  : "Settled"
                                : d.status === 1
                                  ? d.terms.expiry <= time / 1000
                                    ? "Ready to settle"
                                    : Math.ceil(
                                        (d.terms.expiry - time / 1000) / 60,
                                      ) + "m remaining"
                                  : d.terms.deadline > time / 1000
                                    ? "Awaiting confirmation"
                                    : "Expired offer"}
                            </b>
                          </div>
                          <TermsView terms={d.terms} />
                          {d.price && (
                            <p>
                              Exit credit · $
                              {money(fmt(outcome(d.terms, d.price, d.side)), 6)}
                            </p>
                          )}
                          <div className="flex gap-3 flex-wrap">
                            {d.hash && (
                              <a
                                className="secondary"
                                target="_blank"
                                rel="noreferrer"
                                href={
                                  "https://stellar.expert/explorer/testnet/tx/" +
                                  d.hash
                                }
                              >
                                Opening transaction <ExternalLink />
                              </a>
                            )}
                            {d.status === 0 &&
                              d.retry &&
                              d.terms.deadline > time / 1000 && (
                                <button
                                  className="secondary"
                                  disabled={!!busy}
                                  onClick={() => retryOpen(d)}
                                >
                                  Retry opening
                                </button>
                              )}
                            {d.status === 1 &&
                              d.terms.expiry <= time / 1000 && (
                                <button
                                  className="secondary"
                                  disabled={!!busy}
                                  onClick={() => finish(d)}
                                >
                                  Settle privately
                                </button>
                              )}
                            <button
                              className="secondary"
                              onClick={() => {
                                if (
                                  confirm(
                                    "This plaintext receipt reveals the selected trade terms and its on-chain commitment. Export?",
                                  )
                                )
                                  download(
                                    JSON.stringify(
                                      {
                                        id: tradeId(d.terms),
                                        terms: d.terms,
                                        price: d.price,
                                        contract: id,
                                      },
                                      null,
                                      2,
                                    ),
                                    "receipt.json",
                                  );
                              }}
                            >
                              Disclosure receipt
                            </button>
                          </div>
                        </section>
                      ))}
                    </div>
                  ))}
              </>
            )}
          </div>
        )}
        <footer>
          <span>
            <ShieldCheck size={15} /> Stellar Testnet · Test assets only
          </span>
          <a
            href={"https://lab.stellar.org/r/testnet/contract/" + id}
            target="_blank"
            rel="noreferrer"
          >
            View contract <ArrowUpRight size={14} />
          </a>
        </footer>
      </main>
      {modal && (
        <div
          className="overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) M("");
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
                onClick={() => M("")}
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
                    value={q}
                    onChange={(e) => Q(e.target.value)}
                  />
                </label>
                <div className="scroll">
                  {tickers.map(
                    (s, i) =>
                      s.includes(q.toUpperCase()) &&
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
                  Check all terms before accepting. You can lose the full
                  premium. Offer expires {utc(offer.terms.deadline)}.
                </p>
                <button disabled={!!busy} className="primary" onClick={accept}>
                  Accept and pay ${money(fmt(offer.terms.t[4]))}
                </button>
              </>
            ) : (
              <>
                <p>
                  Protect your private notes and keys with a local passphrase.
                  Keep it safe. There is no reset.
                </p>
                <input
                  className="password"
                  autoFocus
                  type="password"
                  aria-label="Vault passphrase"
                  placeholder="Passphrase · 10+ characters"
                  value={pass}
                  onChange={(e) => P(e.target.value)}
                />
                {modal === "Restore backup" ? (
                  <>
                    <input
                      type="file"
                      accept=".option"
                      onChange={async (e) =>
                        R((await e.target.files?.[0]?.text()) || "")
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
                      onClick={() => M("Connect wallet")}
                    >
                      Use another wallet
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="primary"
                      disabled={!!busy}
                      onClick={() => authenticate("Freighter")}
                    >
                      <Wallet />
                      Connect Freighter
                    </button>
                    <button
                      className="secondary"
                      disabled={!!busy}
                      onClick={() => authenticate("Local")}
                    >
                      Create local Testnet wallet
                    </button>
                  </>
                )}
                <button
                  className="textlink"
                  onClick={() =>
                    M(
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
      )}
      {(err || busy || toast) && (
        <div role="status" className={"notice " + (err ? "error" : "")}>
          {busy && <RefreshCw className="animate-spin" size={15} />}{" "}
          {err || busy || toast}
          {!busy && (
            <button
              onClick={() => {
                E("");
                A("");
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
