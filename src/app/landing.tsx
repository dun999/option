"use client";
import {
  Sun,
  Moon,
  ArrowRight,
  ArrowDown,
  ArrowUpRight,
  Plus,
  Menu,
  X,
} from "lucide-react";
import { useState } from "react";
import { Simulator } from "./simulator";
import { Discover } from "./widgets";

import { tickers } from "../protocol";
import type { Data } from "../markets";
import deployment from "../deployment.json";

export const contractLink =
  "https://lab.stellar.org/r/testnet/contract/" + deployment.id;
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
  );
}
export function Network() {
  return (
    <span className="network">
      <em />
      Stellar Testnet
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
    "There are no margin calls or liquidations. The buyer pays the premium and the seller locks the maximum payout when the trade opens. The buyer can still lose the entire premium. Positions cannot be closed early.",
  ],
  [
    "What stays private?",
    "The asset, direction, strike, size, premium and payout stay out of public transaction data. The blockchain shows funding roles, timing, proof data, deposits and withdrawals. Small numbers of traders can make activity easier to link. Share invitation codes only with your intended trading partner.",
  ],
  [
    "How is the final price determined?",
    "The contract uses the Reflector price for the agreed five-minute interval. Either trader can initiate settlement. If the price is still missing after two hours, the contract can return the premium and collateral to their original owners.",
  ],
  [
    "Can I use real funds?",
    "Option runs on Stellar Testnet with valueless test credits. The contracts and proof circuits have not been independently audited. Use a dedicated Testnet wallet and keep an encrypted backup of your notes.",
  ],
];

const steps = [
  [
    "Fund your vault",
    "Connect a Testnet wallet. Claim test USD and shield the amount you want to trade.",
  ],
  [
    "Set your terms",
    "Send an encrypted quote. The buyer pays the premium and the seller locks the maximum payout.",
  ],
  [
    "Settle at expiry",
    "Either party can settle using the expiry price from Reflector. Both vaults receive their share.",
  ],
];
type Props = {
  data: Data;
  time: number;
  fresh: boolean;
  open: (s: string) => void;
  select: (i: number, examplePut?: boolean) => void;
};
export function Landing({ data, time, fresh, open, select }: Props) {
  const [menu, setMenu] = useState(false);
  const launch = () => open("Discover");
  const [underlying, preview] = useState(0);
  const [isPut, choosePut] = useState(false);
  const mark = data.series[tickers[underlying]]?.at(-1)?.[1];
  const start = () => (mark ? select(underlying, isPut) : open("Trade"));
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
          <h1>
            Private options.
            <br /> No liquidations.
          </h1>
          <p>
            Buy calls and puts on crypto, forex and gold through Stellar. Get
            leveraged exposure and risk only your upfront premium.
          </p>
          <div className="actions">
            <button className="primary" onClick={start}>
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
            select={select}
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
            mark={mark || 100000}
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
              <div className="stepsArt" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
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
              <svg
                aria-hidden="true"
                className="privacyArt"
                viewBox="0 0 300 150"
                fill="none"
              >
                <defs>
                  <linearGradient id="rings" x1="0" x2="1" y2="0">
                    <stop stopColor="var(--lilac)" />
                    <stop offset=".52" stopColor="var(--accent)" />
                    <stop offset="1" stopColor="var(--ice)" />
                  </linearGradient>
                </defs>
                <g stroke="url(#rings)" strokeWidth="1.15">
                  {Array.from({ length: 26 }, (_, i) => (
                    <ellipse
                      key={i}
                      cx={74 + i * 6}
                      cy="75"
                      rx={(36 + 18 * Math.cos(i * 0.25)).toFixed(3)}
                      ry={(64 - 7 * Math.cos(i * 0.51)).toFixed(3)}
                      transform={`rotate(${(-25 + 12 * Math.cos(i * 0.26)).toFixed(3)} ${74 + i * 6} 75)`}
                    />
                  ))}
                </g>
              </svg>
            </div>
            <div className="disclosures">
              <dl>
                <div>
                  <dt>Only the two traders</dt>
                  <dd>
                    Asset, direction, strike, premium, position size and payout.
                  </dd>
                </div>
                <div>
                  <dt>Only you</dt>
                  <dd>Your private balance and the notes in your vault.</dd>
                </div>
                <div>
                  <dt>Public on Testnet</dt>
                  <dd>
                    Deposits, withdrawals, proof data, funding roles, expiry
                    batches and oracle prices.
                  </dd>
                </div>
              </dl>
              <p>
                Timing and small pools can still link transactions to a wallet.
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
          <span>Stellar Testnet · Test assets only</span>
          <button onClick={launch}>
            Launch app <ArrowUpRight size={16} />
          </button>
        </div>
      </footer>
    </div>
  );
}
