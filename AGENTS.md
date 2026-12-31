# Guide for coding agents

Option is an options venue on Stellar Testnet that keeps each trade's terms private. A Soroban contract verifies Groth16 proofs, a Next.js app builds them in the browser, and dealer processes compete to take the other side. All money is USDC held by the contract.

## Commands

Run everything from the repository root with Node.js 22.12+ or 24.

| Task | Command | Notes |
| --- | --- | --- |
| Install | `npm ci` | No environment variables needed. |
| Run everything | `npm run live` | Creates Testnet accounts, builds, then starts the app, the price keeper and every dealer in `dealers.json`. Needs network access. Open http://127.0.0.1:3147. |
| Look around without accounts | `npm run preview` | Build and start the app only. The dealers show as offline. |
| All offline checks | `npm run check` | Format, types, unit tests, 22 real proofs and the production build. About a minute. |
| Unit tests only | `npm run test:unit` | About a second. |
| Contract tests | `cd contracts && cargo test` | Needs rustup. The compiler version is pinned. |
| Full trade in a browser, no network | `npm run browser:offline` | Needs a running preview and `npx playwright install chromium`. |
| Full trade on Testnet, no browser | `npm run accounts`, then `npm run demo -- call` | 3–9 minutes. Resumes after an interruption. Also `put`, `close` (leave early), `sale` (hand a position over) and `refund`. `refund` takes over two hours: run it once to open the trade and again after the time it prints. |
| Check the proving keys | `npm run ceremony verify` | Compares every step of the key ceremony with the circuits and the contract. |
| Trade with the real Varial wallet | `npm run browser:varial` | Needs `npm run live` and a person to create the wallet. [Steps](docs/guide.md#test-with-the-varial-wallet). |
| Read a public transaction | `npm run inspect -- <hash>` | Read-only. |

To confirm that the project works, run `npm run check`, then `npm run live` and follow [the browser trade](README.md#make-a-trade).

## Layout

| Path | Contents |
| --- | --- |
| `contracts/src` | The Soroban contract. `lib.rs` is the interface, `oracle.rs` the price rules, `vault.rs` the money and notes, `tree.rs` the Merkle tree, `verifier.rs` the proof check, `test.rs` the tests. |
| `circuits` | Circom circuits: `fund`, `spend`, `settle`, `close` and `transfer`. |
| `ceremony` | The public record of how the proving keys were made. |
| `src/protocol.ts` | Trade terms, notes, commitments and payouts. The reference for the circuits. |
| `src/tree.ts` | The Merkle tree of notes. The same as `contracts/src/tree.rs`. |
| `src/networks.json`, `src/deployment.json` | Every address. |
| `src/vault` | Trade steps shared by the browser and the dealers. |
| `src/dealer` | `policy.ts` decides what to quote, `risk.ts` prices it against the dealer's book, `dealer.ts` holds inventory and settles, `http.ts` serves requests. |
| `src/server` | Fee relay, price keeper and storage upkeep. |
| `src/app` | The website. Control heights and corners are variables at the top of `style.css`. `segmented.tsx` is the shared control for one choice from a few. |
| `scripts` | Processes, demos and browser checks. |

## Rules that are easy to break

- **Amounts are decimal strings of integer micro-units.** Convert with `units` and `fmt` from `src/protocol.ts`. Never do arithmetic on floats for money.
- **Orders are part of the protocol.** The `tickers` list, the nine fields of `Terms.t` and the public signals must match the circuits and `contracts/src/oracle.rs`.
- **Changing a circuit replaces its keys**, which needs a new ceremony, `npm run fixture` and a new deployment. Changing the contract needs `npm run deploy`.
- **Save secrets before sending.** A note or trade key that is lost before the transaction confirms cannot be recovered.
- **Never resend after a lost response.** The network may have accepted the transaction. Check its status first.
- **Show live data or none.** Never fill a gap with saved or invented prices.
- **Never publish terms.** Keep them out of events, logs, relay requests and error messages.
- **Contract error codes are public.** Append new ones in `contracts/src/error.rs` and explain them in `src/contract-errors.ts`. A test compares the two.
- `.env.local`, `build/` and `*.option` files hold private keys or trade secrets. Never commit or print them.

## Before finishing a change

Run `npm run check`. After a contract change, also run `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and `cargo test` in `contracts`. After a UI change, also run `npm run browser:offline` and `node scripts/layout.mjs --offline` against a running preview.
