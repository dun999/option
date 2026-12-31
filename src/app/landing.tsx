"use client";
import {
  Sun,
  Moon,
  Pause,
  Play,
  ArrowRight,
  ArrowDown,
  ArrowUpRight,
  Plus,
  Menu,
  X,
} from "lucide-react";
import { useState, useEffect } from "react";
import { GlassSteps, PrivacyLoop, Prism } from "./glass";
import { Simulator } from "./simulator";
import { Discover } from "./widgets";

import type { Data } from "../market-data";
import { contractLink, network } from "../network";
import type { Ticket } from "../ticket";
import recordedTrade from "../recorded-trade.json";
import { RecordedChainView } from "./chain-view";

export function Brand({ go }: { go: () => void }) {
  return (
    <button className="brand" onClick={go} aria-label="Option home">
      <svg
        viewBox="0 0 32 32"
        width="28"
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M24.42 3.58A15 15 0 0 0 3.58 24.42L9.47 18.53A7 7 0 0 1 18.53 9.47ZM7.58 28.42A15 15 0 0 0 28.42 7.58L22.53 13.47A7 7 0 0 1 13.47 22.53Z" />
      </svg>
      Option
    </button>
  );
}
function MotionToggle() {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    setPaused(document.documentElement.dataset.motion === "paused");
  }, []);
  function toggle() {
    const value = paused ? "running" : "paused";
    document.documentElement.dataset.motion = value;
    setPaused(!paused);
    try {
      localStorage.setItem("option.motion", value);
    } catch {}
  }
  const label = paused ? "Resume animations" : "Pause animations";
  return (
    <button
      type="button"
      className="motionToggle"
      title={label}
      aria-label={label}
      onClick={toggle}
    >
      {paused ? <Play size={14} /> : <Pause size={14} />}
    </button>
  );
}
export function Appearance() {
  function toggle() {
    const root = document.documentElement;
    const theme = root.dataset.theme === "light" ? "dark" : "light";
    root.dataset.theme = theme;
    try {
      localStorage.setItem("option.appearance", theme);
    } catch {}
  }
  return (
    <>
      <MotionToggle />
      <button
        type="button"
        className="appearance"
        onClick={toggle}
        aria-label="Toggle light and dark mode"
        title="Toggle light and dark mode"
      >
        <Sun size={16} />
        <Moon size={16} />
      </button>
    </>
  );
}
export function Network() {
  return (
    <span className="network" title={"Connected to Stellar " + network.name}>
      <em />
      {network.name}
    </span>
  );
}
const questions = [
  [
    "How does leverage work?",
    "The premium buys exposure to a larger amount of the underlying asset. For example, a $100 premium for $1,000 of exposure gives 10× notional leverage. Your actual return depends on the strike, the payout cap and the price at expiry.",
  ],
  [
    "Can my position be liquidated?",
    "There are no margin calls or liquidations. The buyer pays the premium and the seller locks the maximum payout when the trade opens. The buyer can still lose the entire premium.",
  ],
  [
    "Can I leave before expiry?",
    "Yes. Ask the dealers what they pay for your position, or send a code to someone you know. If your counterparty buys it back, the trade ends. Anybody else takes your place, and your counterparty does not have to agree. The former and the new holder both know the terms.",
  ],
  [
    "Who takes the other side?",
    "Dealers compete for each request and answer in seconds, or you can trade with someone you know. The dealers you ask see the terms, and so does your counterparty. Everyone else sees only the public record. This site runs both of its dealers itself. The code is open, so anyone can run another.",
  ],
  [
    "What stays private?",
    "The asset, direction, strike, size, premium and payout stay out of public transaction data. A payment could come from any deposit or payout in the vault. The blockchain does show when trades open and end, and the amounts of deposits and withdrawals. Matching amounts and times can still link them. Share request codes only with your intended trading partner.",
  ],
  [
    "How is the final price determined?",
    "The contract uses Reflector's price at the exact expiry. For BTC, ETH and XLM, RedStone must agree within 5% when it has a price within two hours of expiry. If the price is missing or still disputed two hours after expiry, both sides get their money back.",
  ],
  [
    "What money does it use?",
    "USDC, held by the contract from the deposit to the withdrawal. This deployment runs on Stellar Testnet, where Circle's USDC has no value. The contract and proof circuits have not been independently audited. Keep an encrypted backup of your vault.",
  ],
];

const steps = [
  [
    "Fund your vault",
    "Connect a wallet and deposit USDC. From then on, nobody can see what you do with it.",
  ],
  [
    "Set your terms",
    "Buy or sell an option at the best of several firm quotes, or trade with someone you know. The buyer pays the premium and the seller locks the maximum payout.",
  ],
  [
    "Leave early or settle",
    "Sell your position whenever a price suits you, or hold it to expiry. The dealer settles for you about a minute later.",
  ],
];
type Props = {
  data: Data;
  time: number;
  fresh: boolean | undefined;
  open: (s: "Trade" | "Discover") => void;
  start: (example: Ticket) => void;
};
export function Landing({ data, time, fresh, open, start }: Props) {
  const [menu, setMenu] = useState(false);
  const launch = () => open("Discover");
  const [underlying, preview] = useState(0);
  const [isPut, choosePut] = useState(false);
  function jump(id: string) {
    setMenu(false);
    if (id === "top") return window.scrollTo(0, 0);
    document.getElementById(id)?.scrollIntoView({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }
  return (
    <div
      className="landing"
      onKeyDown={(e) => {
        if (e.key === "Escape") setMenu(false);
      }}
    >
      <header id="top">
        <div className="headerInner">
          <Brand go={() => jump("top")} />
          <nav id="navigation" className={menu ? "show" : ""}>
            <button onClick={() => jump("markets")}>Markets</button>
            <button onClick={() => jump("simulator")}>Payoff simulator</button>
            <button onClick={() => jump("how")}>How it works</button>
            <button onClick={() => jump("privacy")}>Privacy</button>
            <button onClick={() => jump("faq")}>FAQ</button>
          </nav>
          <div className="tools">
            <Appearance />
            <a
              className="contractLink"
              href={contractLink}
              target="_blank"
              rel="noreferrer"
            >
              Contract <ArrowUpRight size={14} />
            </a>
            <button className="launch" onClick={launch}>
              Launch app
            </button>
            <button
              className="hamburger"
              aria-label="Toggle navigation"
              aria-controls="navigation"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
        </div>
      </header>
      <main onClick={() => setMenu(false)}>
        <section className="intro prism">
          <Prism />
          <h1>
            Private leverage
            <br /> without liquidation.
          </h1>
          <p>
            Trade private options on Stellar across crypto, forex and gold. Your
            risk is limited to the premium you pay upfront.
          </p>
          <div className="actions">
            <button className="primary" onClick={() => open("Trade")}>
              Start trading <ArrowRight size={16} aria-hidden="true" />
            </button>
            <button className="learn" onClick={() => jump("how")}>
              How it works <ArrowDown size={16} aria-hidden="true" />
            </button>
          </div>
        </section>
        <section id="markets" aria-label="Market preview">
          <Discover
            data={data}
            time={time}
            fresh={fresh}
            select={() => {}}
            preview={{
              launch,
              choose: (i: number) => {
                preview(i);
                jump("simulator");
              },
            }}
          />
        </section>
        <section className="pageBand" id="simulator">
          <Simulator
            asset={underlying}
            data={data}
            time={time}
            fresh={fresh}
            put={isPut}
            setPut={choosePut}
            start={start}
          />
        </section>
        <section className="pageBand" id="how">
          <div className="split">
            <div>
              <span className="kicker">How it works</span>
              <h2>From quote to settlement.</h2>
              <GlassSteps />
            </div>
            <ol className="process">
              {steps.map(([title, copy], i) => (
                <li key={title}>
                  <span>0{i + 1}</span>
                  <div>
                    <h3>{title}</h3>
                    <p>{copy}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>
        <section className="pageBand" id="privacy">
          <div className="split">
            <div>
              <span className="kicker">Privacy on Stellar</span>
              <h2>What the chain sees.</h2>
              <p>
                Both traders can read the contract terms. Zero-knowledge proofs
                let the contract check a trade without publishing those terms.
              </p>
              <PrivacyLoop />
            </div>
            <div className="disclosures">
              <h3>A settled trade on {network.name}</h3>
              <RecordedChainView
                terms={recordedTrade.terms}
                saved={recordedTrade.opening}
              />
              <p>
                Matching amounts and times of deposits and withdrawals can still
                link activity to a wallet.
              </p>
            </div>
          </div>
        </section>
        <section className="pageBand" id="faq">
          <div className="split">
            <div>
              <span className="kicker">FAQ</span>
              <h2>Common questions.</h2>
            </div>
            <div className="faqs">
              {questions.map(([title, body]) => (
                <details key={title}>
                  <summary>
                    {title}
                    <Plus size={20} />
                  </summary>
                  <p>{body}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>
      <footer>
        <div className="siteFoot">
          <Brand go={() => window.scrollTo(0, 0)} />
          <span>Stellar {network.name} · USDC</span>
          <button onClick={launch}>
            Launch app <ArrowUpRight size={16} />
          </button>
        </div>
      </footer>
    </div>
  );
}
