# Option

**Trade a capped call or put on Stellar Testnet without publishing the asset, strike, size or premium.** The buyer pays up front. The seller locks the maximum payout. Neither side can be liquidated.

[Run locally](#run-locally) · [Verify a trade](#verify-a-trade) · [Testnet evidence](VERIFICATION.md) · [Soroban contract](https://lab.stellar.org/r/testnet/contract/CAALPLRMJWGU6S6FJEHIVCXE67VD7RKMX6DNDNZCKYRMZZ33CX2W7UTM)

## Why keep an option private?

Suppose a miner needs to sell BTC next month to pay for electricity. The miner buys a put that pays if BTC ends below $45,000. The seller needs to know how much BTC the miner wants to protect and at what price. If the miner’s wallet is public, other dealers could use those details when pricing the miner’s next trade.

**With Option, only the buyer and their chosen seller need the terms.** They exchange a quote privately. Stellar uses zero-knowledge proofs to check that both sides funded the trade and that the payout is correct. The trade instructions don’t reveal whether the buyer chose a call or a put.

### Evidence from options markets

- **Some traders hide order size.** [Anand and Chakravarty (2007)](https://doi.org/10.1017/S0022109000002234) found evidence that options traders split orders into smaller trades to blend in with other activity.
- **Trading patterns carry information.** [Researchers studying Bitcoin options on Deribit](https://arxiv.org/abs/2109.02776) found that groups of trades revealed expectations about Bitcoin’s direction. A single put could be a hedge or a bet.
- **Private quotes exist today.** [GRVT](https://github.com/gravity-technologies/api-spec/blob/aa323858ecd4fcb031a2e74bca1a98b454a05576/artifacts/apidocs/schemas/trade.md) leaves trades negotiated through private quote requests out of its public feed.
- **Creating an option can expose its terms.** On Opyn, a [public record](https://github.com/opynfinance/GammaProtocol/blob/master/contracts/core/Controller.sol#L153-L160) links a wallet and quantity to a [token that lists the strike and option type](https://github.com/opynfinance/GammaProtocol/blob/master/contracts/core/Otoken.sol#L20-L36).

**Privacy has limits.** The expiry, deadlines, funding roles and transaction times remain public. Deposits and withdrawals reveal wallets and amounts, which can help observers link trades in a small pool. Anyone with a request code can read its terms.

## Run locally

Install **Node.js** and **npm**. Tested on Linux with Node 22.23.2 and 24.22.3. The preview needs no wallet, API key, Rust installation or Testnet funding. If you already have the source, open the folder containing `package.json` and start at `npm ci`.

```sh
git clone https://github.com/dun999/option.git
cd option
npm ci
npm run preview
```

Wait for **Ready**, then open [http://127.0.0.1:3147](http://127.0.0.1:3147). Keep the terminal running.

1. Open **Payoff simulator** and select **Put**.
2. Drag the expiry price all the way left. The buyer’s net result should be **+$400**. Drag it all the way right to see **−$100**.
3. Choose **Edit BTC trade** to change the strike, premium or payout cap. Browse [Markets](http://127.0.0.1:3147/market) to try another asset.

The app uses saved prices when live data is unavailable. You can still explore the calculator and ticket. Sending a quote requires a recent price. Press `Ctrl+C` to stop the server. To restart without rebuilding, run `npm start -- -H 127.0.0.1 -p 3147`.

![Option trade ticket with the BTC price, capped payoff curve, break-even and maximum loss](docs/trade.png)

[Landing page](docs/landing.png) · [Mobile markets](docs/markets-mobile.png) · [Two-wallet guide](docs/guide.md#two-wallet-walkthrough)

### Check the code offline

After `npm ci`, run this from the project folder. No server or accounts are needed.

```sh
npm run check
```

This checks formatting and TypeScript, runs the tests, then builds the app. The tests cover 16 proofs, 500 payout cases, encrypted quotes, recovery, interrupted submissions and missing prices. For a quick check without generating proofs or building the app, run `npm run test:unit`. See the [code map](docs/guide.md#code-map) for the files behind each step.

## Verify a trade

**Stellar Testnet only.** The contract uses valueless test USD. In this [recorded BTC put](VERIFICATION.md#fresh-clone-checks), the buyer paid $100 and received $132.18 at expiry, a net gain of $32.18. The seller received the remaining $467.82. See [how the payout works](docs/guide.md#economics).

### Run a live trade in the terminal

After `npm ci`, run these commands from the project folder. Leave the web server and keeper stopped. You need access to Stellar Testnet, Friendbot and the Reflector price feed.

```sh
npm run accounts
npm run demo -- put
```

- `npm run accounts` creates disposable buyer, seller and fee sponsor keys in `.env.local` (ignored by Git) and requests test XLM. The script sets `BUYER_SECRET`, `SELLER_SECRET` and `SPONSOR_SECRET` automatically and reuses them on later runs. Keep this file and `build/demo-*.json` private.
- Allow **3–9 minutes** for the demo. It opens a BTC put, waits for the expiry price, settles and withdraws the payouts. Look for `PASS · put settled · 600 test USD distributed`. Run the printed `npm run inspect` command to check the public transactions.
- For a call, run `npm run demo -- call` after the put finishes. Run one trade at a time.

| Recorded Testnet run | Opening | Settlement |
| --- | --- | --- |
| BTC call | [Two funding proofs](https://stellar.expert/explorer/testnet/tx/df75e40f7af7c48fcb83aec7a33b3e6bf547f15f6ca3212f2acebaac15994e7b) | [Buyer settled](https://stellar.expert/explorer/testnet/tx/05eaa9c76ab6315b3759aa5531a7faeb9320ce1c74d03187cde3584b78a48c6d) |
| BTC put | [Two funding proofs](https://stellar.expert/explorer/testnet/tx/79960e1cd78a063e44a300528fb03d7c80c076565849f713e336bb64c9aeb5d7) | [Seller settled](https://stellar.expert/explorer/testnet/tx/a282ab5fae53b24ffff9cf801c3e9d47e9b8ff8819c869d1959e93bd4c0ba73f) |

The [verification report](VERIFICATION.md) lists oracle snapshots, withdrawals, measured proof times and checks still outstanding. Testnet history can expire. A fresh demo generates new hashes.

### Trade with two browser wallets

Stop any running preview first. Run `npm run accounts` to set up the fee sponsor, then `npm run preview` so the server loads `.env.local`. In a second terminal in the same folder, run `npm run keeper` and leave it running through expiry to record the price.

Open the app in two separate browser profiles. In each, select **Connect wallet** and **Create local Testnet wallet**. These wallets are separate from the terminal demo accounts. Follow the [two-wallet walkthrough](docs/guide.md#two-wallet-walkthrough). Browser trades start at a one-hour expiry. Keep the relay on your own machine.

<details>
<summary>Optional browser checks</summary>


With `npm run preview` running, open a second terminal in the same folder. Install Chromium once or set `CHROME` to the path of an existing Chromium executable.

```sh
npx playwright install chromium
node scripts/layout.mjs --offline
node scripts/motion.mjs
npm run bench
npm run browser:offline
```

The layout check simulates a price feed outage at 17 widths. The motion and benchmark scripts test animation controls and verify three browser-generated funding proofs.

`npm run browser:offline` restores two disposable test wallets, exchanges an encrypted quote, generates both funding proofs and checks both portfolios. It simulates the price feed, Stellar reads and relay receipt. It sends no transactions.

For a **live** price check, run `node scripts/layout.mjs` without the flag. With a funded sponsor and live prices, `npm run browser` creates two disposable wallets, tests backup recovery, exchanges a quote and opens a Testnet position. It stops after both portfolios sync. Use the terminal demo to see settlement and withdrawals. Finish any terminal demo before using the same sponsor in the browser.

</details>

## How it works

| Step | What runs | Code |
| --- | --- | --- |
| Shield | The vault records a commitment to a funded note. A nullifier prevents a second spend. | [Vault](contracts/src/vault.rs) |
| Negotiate | The buyer shares a request privately. The seller replies with an encrypted offer and a funding proof. | [Quote and vault encryption](src/privacy.ts) |
| Open | Soroban verifies both Groth16 proofs with BN254 host functions. It locks the premium and cap in one transaction. | [Engine](contracts/src/lib.rs) · [Verifier](contracts/src/verifier.rs) · [Circuits](circuits) |
| Settle | Either party proves the payoff against a shared batch of 25 Reflector observations. If a price is still missing after two hours, either party can prove a refund. | [Oracle](contracts/src/oracle.rs) · [Payoff](src/protocol.ts) |
| Withdraw | Each party proves ownership of a note and binds the withdrawal to a Stellar address. | [Exit circuit](circuits/exit.circom) · [Fee relay](src/server/relay.ts) |

All four contract components share [one Testnet deployment](src/deployment.json). The browser generates proofs locally. Share request codes only with the intended counterparty.

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Clone returns “Repository not found” | Check the signed-in GitHub account and repository access. |
| Friendbot times out | Retry `npm run accounts`. It reuses the saved keys. For a browser wallet choose **Fund XLM**. |
| Live prices unavailable | The app retries every minute. Check [the market feed](http://127.0.0.1:3147/api/markets). A 503 means the server cannot get fresh data. You can explore the calculator and ticket while quotes are paused. |
| Demo stopped or lost connection | Rerun the same command in the same checkout. Keep `.env.local` and `build/demo-*.json` private. A completed demo rechecks the saved position. Move its state file to a secure location to start a new one. |
| Browser cannot find a vault | Use the same profile and exact URL. `localhost` and `127.0.0.1` have separate storage. After a pending transaction, sync before retrying. |
| Chromium missing | Install it as above or set `CHROME` to a local Chromium executable. Set `ORIGIN` if you change the app URL. |

This prototype uses a development trusted setup and has no independent security audit. Testnet may reset. See the [implementation and deployment guide](docs/guide.md#implementation) for oracle coverage, privacy limits, build verification and redeployment.
