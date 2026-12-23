# Option

**Private trades. Defined risk. No liquidations.**

Option lets two people trade a capped call or put on Stellar Testnet without publishing the asset, direction, strike, size or premium in the trade instructions. The buyer prepays the premium. The seller locks the maximum payout. Only the price at expiry determines the result.

[Run locally](#run-locally) · [Verify a trade](#verify-a-trade) · [Two-wallet guide](docs/guide.md#two-wallet-walkthrough) · [Testnet evidence](VERIFICATION.md) · [Soroban contract](https://lab.stellar.org/r/testnet/contract/CAALPLRMJWGU6S6FJEHIVCXE67VD7RKMX6DNDNZCKYRMZZ33CX2W7UTM)

![Option trade ticket with the BTC price, capped payoff curve, break-even and maximum loss](docs/trade.png)

[Landing page](docs/landing.png) · [Mobile markets](docs/markets-mobile.png)

## Where to start

| Goal | Start here | Expected result |
| --- | --- | --- |
| Check the math locally | [Install and test](#run-locally) | 15 proofs and 500 payout cases |
| Explore the product | [Open the app](#open-the-app) | Interactive payoff chart and 25 listed markets |
| Trace test USD | [Verify a trade](#verify-a-trade) | Two funded wallets, one settlement, both withdrawals |
| Inspect an existing trade | [Transaction history](VERIFICATION.md#fresh-clone-checks) | Public proofs, oracle batch and withdrawal records |

## What happens if BTC falls 50%?

Suppose BTC starts at $100,000. A buyer pays $100 for a call on 0.01 BTC with a $100,000 strike and a $500 payout cap. That buys $1,000 of exposure for $100, or 10× notional leverage. A drop to $50,000 during the trade leaves it open. The buyer can still lose the entire premium.

| BTC at expiry | Buyer receives | Buyer profit or loss |
| ---: | ---: | ---: |
| $50,000 | $0 | −$100 |
| $110,000 | $100 | $0 |
| $120,000 | $200 | +$100 |
| $200,000 | $500 | +$400 |

The seller receives the balance of the $600 locked at opening. A put pays when the price finishes below the strike. Both products use valueless test USD issued inside the contract.

## Run locally

Tested on Linux with **Node.js 22.23.2 and npm 10.9.8**. This repository is private. Sign in to GitHub with an account that has read access. If needed, configure HTTPS authentication with `gh auth login` followed by `gh auth setup-git`. If you received a source ZIP, extract it, enter the folder with `package.json` and start at `npm ci`.

```sh
git clone https://github.com/dun999/option.git
cd option
npm ci
npm run typecheck
npm test
```

The type check covers the app and CLI. Look for `PASS` at the end of the tests. The local suite also covers encrypted quotes, recovery and missing prices. Tests run offline after installation. The app ships with the prover and keys for the existing contract. Rust, Stellar CLI and Freighter are optional. Live trades require internet access to Stellar Testnet, Friendbot and Reflector.

### Open the app

```sh
npm run accounts
npm run build
npm start -- -H 127.0.0.1 -p 3147
```

Open [the landing page](http://127.0.0.1:3147/) and drag the expiry price on the calculator. Select **Edit trade** to carry the example into the ticket. Or go to [Markets](http://127.0.0.1:3147/market), search for BTC and switch between a call and a put. You can explore without connecting a wallet.

For a browser trade, run `npm run keeper` in a second terminal in the same folder. Leave it running through expiry to record the oracle snapshot. Follow the [two-wallet walkthrough](docs/guide.md#two-wallet-walkthrough) with two browser profiles. Use **Create local Testnet wallet** for each. Browser expiries start at one hour.

**Testnet only.** `npm run accounts` creates three disposable keys in the ignored `.env.local` file and requests test XLM from Friendbot. The browser creates its own wallets. Keep all keys private and the relay on your machine. Use fresh Testnet wallets only.

## Verify a trade

For the shortest live demonstration, run the following from the repository root after `npm ci`. The CLI uses a buyer, seller and fee sponsor. It collects the oracle price itself, so you can leave the web server and keeper stopped.

```sh
npm run accounts
npm run demo -- call
npm run demo -- put
```

Run one demo at a time. The account command reuses existing demo keys. Allow roughly **3–9 minutes per trade** under normal Testnet conditions. Each demo opens a BTC position for a nearby five-minute boundary, prints its next check in UTC, then waits for Reflector. The buyer submits the call settlement and the seller submits the put settlement. Each uses its own signing key.

**Check the result.** Look for the opening hash, replay and early settlement rejections, an expiry price, the settlement hash, and withdrawals of nonzero payouts. Each demo should end with `PASS` and a total distribution of 600 test USD. Copy the final `npm run inspect` command to decode the two public transactions.

| Recorded Testnet run | Opening | Settlement |
| --- | --- | --- |
| BTC call | [Two funding proofs](https://stellar.expert/explorer/testnet/tx/df75e40f7af7c48fcb83aec7a33b3e6bf547f15f6ca3212f2acebaac15994e7b) | [Buyer settled](https://stellar.expert/explorer/testnet/tx/05eaa9c76ab6315b3759aa5531a7faeb9320ce1c74d03187cde3584b78a48c6d) |
| BTC put | [Two funding proofs](https://stellar.expert/explorer/testnet/tx/79960e1cd78a063e44a300528fb03d7c80c076565849f713e336bb64c9aeb5d7) | [Seller settled](https://stellar.expert/explorer/testnet/tx/a282ab5fae53b24ffff9cf801c3e9d47e9b8ff8819c869d1959e93bd4c0ba73f) |

The [verification report](VERIFICATION.md) lists oracle snapshots, withdrawals, measured proof times and checks still outstanding. Testnet history can expire. A fresh demo generates new hashes.

## Run the browser checks

With the production server running on port 3147, use another terminal in the repository root. Finish the CLI demos first to avoid concurrent sponsor transactions.

```sh
npx playwright install chromium
node scripts/layout.mjs
node scripts/motion.mjs
npm run bench
npm run browser
```

The layout check covers both routes at 17 widths and needs fresh market data. The motion check verifies animation playback, pause and reduced motion. The benchmark generates and verifies three browser funding proofs. The browser test creates two disposable wallets in isolated Chromium sessions, shields funds, restores both backups, exchanges a quote and opens a real Testnet position. It stops after the portfolios sync. Use the CLI demos above to see settlement and withdrawal in minutes.

## How it works

| Step | What runs | Code |
| --- | --- | --- |
| Shield | The vault records a commitment to a funded note. A nullifier prevents a second spend. | [Vault](contracts/src/vault.rs) |
| Negotiate | The buyer shares a request privately. The seller replies with an encrypted offer and a funding proof. | [Quote and vault encryption](src/privacy.ts) |
| Open | Soroban verifies both Groth16 proofs with BN254 host functions. It locks the premium and cap in one transaction. | [Engine](contracts/src/lib.rs) · [Verifier](contracts/src/verifier.rs) · [Circuits](circuits) |
| Settle | Either party proves the payoff against a shared batch of 25 Reflector observations. If a price is still missing after two hours, either party can prove a refund. | [Oracle](contracts/src/oracle.rs) · [Payoff](src/protocol.ts) |
| Withdraw | Each party proves ownership of a note and binds the withdrawal to a Stellar address. | [Exit circuit](circuits/exit.circom) · [Fee relay](src/app/api/relay/route.ts) |

All four contract components share [one Testnet deployment](src/deployment.json). The browser generates proofs locally. Deposits, withdrawals, wallet addresses at the pool boundary, expiry, deadlines, proof inputs and timing are public. Small spend sets and network metadata can link activity. Anyone holding a request code can read its terms. Share codes only with the intended counterparty.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Clone returns “Repository not found” | Check the signed-in GitHub account and repository access. |
| Friendbot times out | Retry `npm run accounts`. It reuses the saved keys. For a browser wallet choose **Fund XLM**. |
| Market unavailable | Wait for recent feed data or choose another active market. The sample chart cannot authorize a trade. MATIC had no recent prices during verification. |
| Demo stopped or lost connection | Rerun the same command in the same checkout. Keep `.env.local` and `build/demo-*.json` private. A completed demo rechecks the saved position. Move its state file to a secure location to start a new one. |
| Browser cannot find a vault | Use the same profile and exact URL. `localhost` and `127.0.0.1` have separate storage. After a pending transaction, sync before retrying. |
| Chromium missing | Install it as above or set `CHROME` to a local Chromium executable. Set `ORIGIN` if you change the app URL. |

This prototype uses a development trusted setup and has no independent security audit. Testnet may reset. See the [implementation and deployment guide](docs/guide.md#implementation) for oracle coverage, privacy limits, build verification and redeployment.
