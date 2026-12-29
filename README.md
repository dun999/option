# Option

**Option lets two people trade a capped call or put on Stellar Testnet without publishing the asset, direction, strike, quantity or premium.** The buyer pays a premium up front. The seller locks the largest possible payout. Stellar checks both payments and the final payout using zero-knowledge proofs.

[How to run](#how-to-run) · [Verify a trade](#verify-a-trade) · [How it works](#how-it-works) · [What is simulated or unfinished](#what-is-simulated-or-unfinished)

## Who it’s for

Option is for buyers who want protection against a price move and sellers willing to provide it. The two parties find each other independently and negotiate by sharing private codes.

For example, a miner needs to sell BTC next month to pay for electricity. A **put** pays if BTC finishes below an agreed price, called the strike. A **call** pays if it finishes above the strike. Publishing the miner’s strike and trade size could give other dealers an advantage when pricing the next trade. With Option, the miner sends a private request to a chosen dealer and reviews the reply before accepting.

## Verify a trade

**Network** · Stellar Testnet, using valueless test USD issued inside the contract.

**Soroban contract ID** · [`CAALPLRMJWGU6S6FJEHIVCXE67VD7RKMX6DNDNZCKYRMZZ33CX2W7UTM`](https://lab.stellar.org/r/testnet/contract/CAALPLRMJWGU6S6FJEHIVCXE67VD7RKMX6DNDNZCKYRMZZ33CX2W7UTM)

[Deployment transaction](https://stellar.expert/explorer/testnet/tx/f19cc11be76f6b9f91f1e42af51f2b164a315eb88af94ddfd82b206016b61c17) · [Contract ID used by the app](src/deployment.json) · [Recorded Testnet results](VERIFICATION.md#fresh-clone-checks)

These Testnet trades ran on **23 December 2026**. Open any transaction below and check that it succeeded on the contract above. The first three columns of links show ledger numbers. The last two show amounts in test USD. We disclosed the terms of these demo trades so you can check the math.

| Recorded trade | Open | Record prices | Settle | Buyer withdrawal | Seller withdrawal |
| --- | --- | --- | --- | --- | --- |
| BTC put | [6402470](https://stellar.expert/explorer/testnet/tx/79960e1cd78a063e44a300528fb03d7c80c076565849f713e336bb64c9aeb5d7) | [6402530](https://stellar.expert/explorer/testnet/tx/fbf6fba4aec3d5cbf26e75d8681e49a0345c9cd9391894b59efba9e767169965) | [6402534](https://stellar.expert/explorer/testnet/tx/a282ab5fae53b24ffff9cf801c3e9d47e9b8ff8819c869d1959e93bd4c0ba73f) | [132.181902](https://stellar.expert/explorer/testnet/tx/4f6f3afcf9af1d0274f9337726189d9f76e09444c99ae96f3091d0151ef84403) | [467.818098](https://stellar.expert/explorer/testnet/tx/c69b60c00d6f1056260fb46b97c64d00d74058ae9fcd092b9da62276fd0382a3) |
| BTC call | [6402412](https://stellar.expert/explorer/testnet/tx/df75e40f7af7c48fcb83aec7a33b3e6bf547f15f6ca3212f2acebaac15994e7b) | [6402458](https://stellar.expert/explorer/testnet/tx/532e585d6d08df47bb2e93a7369d4e213621778291b93cfd7e760d484128fe4b) | [6402462](https://stellar.expert/explorer/testnet/tx/05eaa9c76ab6315b3759aa5531a7faeb9320ce1c74d03187cde3584b78a48c6d) | [168.659167](https://stellar.expert/explorer/testnet/tx/6863f30d508e40831748c9ebd5f60c97945a5ece3bb83cc42a02b66f58143e2e) | [431.340833](https://stellar.expert/explorer/testnet/tx/44cf8b0c2b140c18136d98bc039a4bcecd156926ef3541c4609eef347243e92f) |

**Check the put by hand.** The buyer paid 100 test USD for protection on 0.025 BTC at a strike of 52,000 USD. The seller put up 500 test USD. BTC finished at 46,712.723898 USD. The contract calculates `(52,000 − 46,712.723898) × 0.025` and rounds down to six decimal places. That gives the buyer **132.181902** test USD. After the premium, the buyer gained **32.181902**. The seller withdrew the remaining **467.818098**. Together they withdrew exactly **600**.

After installing dependencies below, you can also check the put’s opening and settlement from the terminal. This command reads public transactions and needs no wallet.

```sh
npm run inspect -- 79960e1cd78a063e44a300528fb03d7c80c076565849f713e336bb64c9aeb5d7 a282ab5fae53b24ffff9cf801c3e9d47e9b8ff8819c869d1959e93bd4c0ba73f
```

Expect `open` with two 256-byte proofs and `settle` with one. The [inspection script](scripts/inspect.ts) also checks the contract ID and transaction status. Testnet history can expire. [Run a fresh trade](#run-a-live-trade-in-the-terminal) to get new hashes.

## How to run

| Goal | Command after installation | What you need |
| --- | --- | --- |
| Explore the app and payoff calculator | `npm run preview` | A browser. No keys or wallet. |
| Open, settle and withdraw on Stellar Testnet | `npm run accounts` then `npm run demo -- put` | Network access to Stellar Testnet, Friendbot and Reflector. |
| Try both sides without sending a transaction | `npm run browser:offline` | The running preview and [Chromium](#browser-checks). |

### Run locally

Install **Node.js 24** with npm, or use Node.js 22.12 or later in the 22.x series. Tested on Linux with Node 22.23.2 and 24.22.3. The contract and proving files are included. You can run the demo without Rust, Stellar CLI or a separate deployment.

**Get the source.** If you received a ZIP, extract it and open a terminal in the `option` folder containing `package.json`. If you have GitHub access, you can clone the repository instead.

```sh
git clone https://github.com/dun999/option.git
cd option
```

**Start the demo.** Run these commands in the project folder. No environment variables are required.

```sh
npm ci
npm run preview
```

Wait for **Ready**. Keep the terminal running and open [http://127.0.0.1:3147](http://127.0.0.1:3147).

1. Scroll to **Payoff simulator** and choose **Put**.
2. Drag the expiry price all the way left. The buyer’s net result should be **+$400**. Drag it all the way right to see **−$100**.
3. Select **Edit BTC trade** to change the strike, premium or payout cap. Browse [Markets](http://127.0.0.1:3147/market) to try another asset.

Press `Ctrl+C` to stop the preview. To restart without rebuilding, run `npm start -- -H 127.0.0.1 -p 3147`.

![Option trade ticket with the BTC price, capped payoff curve, break-even and maximum loss](docs/trade.png)

[Landing page](docs/landing.png) · [Mobile markets](docs/markets-mobile.png) · [Two-wallet guide](docs/guide.md#two-wallet-walkthrough)

### Run a live trade in the terminal

After `npm ci`, stop the preview and any running keeper. Run these commands from the project folder. The terminal demo handles both sides and records the expiry price itself.

```sh
npm run accounts
npm run demo -- put
```

1. Account setup creates three disposable Testnet accounts and requests test XLM from Friendbot. The fee sponsor pays transaction fees. No personal wallet is required.
2. Allow **3–9 minutes** under normal network conditions. The script claims test USD, funds the trade, opens a BTC put, waits for expiry, records prices, settles and withdraws the payouts.
3. Look for `PASS · put settled · 600 test USD distributed`. Copy the printed `npm run inspect` command to verify the new transactions. The split depends on BTC at expiry.
4. To try a call, run `npm run demo -- call` after the put finishes. Run one trade at a time.

The script saves its progress in `build/demo-put.json` or `build/demo-call.json`. If interrupted, keep that file and rerun the same command in the same folder. A completed demo rechecks the saved position. To start a new trade of the same type, first confirm both withdrawals and move the completed file somewhere private.

### Environment variables

**The preview, public transaction check and offline tests require no secrets.** For the live demo, `npm run accounts` creates `.env.local` if absent and reuses it on later runs. Let the script generate the keys. Keep `.env.local`, demo state files and vault backups private.

| Variable | Used by | Setup |
| --- | --- | --- |
| `BUYER_SECRET`, `SELLER_SECRET` | The terminal demo’s two trading accounts | Generated by `npm run accounts` |
| `SPONSOR_SECRET` | The terminal demo, browser fee relay and price keeper | Generated by `npm run accounts`. Restart the preview after setup. |
| `CHROME` | Browser checks only | Optional path to an installed Chromium executable |
| `ORIGIN` | Browser checks only | Optional app URL, defaults to `http://127.0.0.1:3147` |

### Trade with two browser wallets

For a live browser trade, stop the terminal demo and any running preview. In terminal one, run `npm run accounts` and then `npm run preview`. In terminal two, from the same folder, run `npm run keeper`. The keeper records prices at expiry. Leave both terminals running and keep the fee relay local.

Open the app in two **separate browser profiles**. In each, select **Launch app → Connect wallet**, enter a passphrase of at least 10 characters and choose **Create local Testnet wallet**. These wallets are separate from the terminal demo accounts. Claim test USD, shield 1,000 in each profile and follow the [two-wallet walkthrough](docs/guide.md#two-wallet-walkthrough). The shortest browser expiry is one hour.

### Browser checks

With the preview running, open another terminal in the project folder. Install Chromium once or set `CHROME` to the path of an existing Chromium executable.

```sh
npx playwright install chromium
npm run browser:offline
```

Look for `PASS · offline browser trade with simulated ledger`. The test restores two wallets, exchanges an encrypted quote, generates both funding proofs, opens a simulated position and checks that both wallets recover it after a reload.

<details>
<summary>More checks for developers</summary>

- `npm run test:unit` runs the fast offline regression tests. `npm run check` checks formatting and TypeScript, runs the unit and proof suites, then builds the app. Stop the preview first. The proof suite covers 16 proofs, 500 payout cases, encrypted quotes, recovery and missing prices. See the [code map](docs/guide.md#code-map).
- With the preview running, `node scripts/layout.mjs --offline` simulates a price feed outage and checks both routes at 17 widths. `node scripts/motion.mjs` tests motion controls. `npm run bench` generates and verifies three funding proofs in the browser.
- For a live feed check, run `node scripts/layout.mjs` without the flag. With a funded sponsor and live prices, `npm run browser` creates two disposable wallets, tests recovery and opens a **real Testnet position**. It stops after both portfolios sync. Use the terminal demo to see settlement and withdrawals.

</details>

## How it works

1. **Fund both sides.** Each trader deposits test USD into the [vault](contracts/src/vault.rs). The contract records a commitment, a public identifier for a private balance called a note. It also tracks which notes have been spent without publishing the note secrets.
2. **Agree on terms.** The buyer sends a request code over a trusted channel. The seller replies with an [encrypted offer](src/privacy.ts) and proof of collateral. The buyer reviews the final terms and proves they can pay the premium.
3. **Open together.** The [Soroban contract](contracts/src/lib.rs) checks both [funding proofs](contracts/src/verifier.rs) in one transaction. Both sides fund the position up front, so neither faces a margin call.
4. **Settle at expiry.** The [oracle registry](contracts/src/oracle.rs) requests prices for all 25 markets from Reflector. Either trader can prove the [payout](src/protocol.ts) against the shared batch without revealing the selected market. If that price is still missing after two hours, either side can prove a refund.
5. **Withdraw independently.** Each trader can withdraw their own payout. The [withdrawal proof](circuits/exit.circom) binds the payment to the chosen Stellar address.

The browser generates proofs locally. The [fee relay](src/server/relay.ts) submits the public proof data. The vault, options engine, proof verifier and oracle registry share one deployment. See [the payout rules](docs/guide.md#economics) and [implementation guide](docs/guide.md#implementation).

## What is simulated or unfinished

| Part | Current behavior |
| --- | --- |
| Testnet trading | The live demo calls the deployed contract. Test USD is an internal credit with no monetary value. There is no mainnet trading or real asset delivery. |
| Simulator and prices | The slider calculates hypothetical results. The app can display [saved prices](src/history.json) during outages. New requests require recent live data. Markets without a usable price stay disabled. |
| Offline browser test | `npm run browser:offline` uses the [simulated ledger](scripts/browser-fixture.ts). It supplies test balances, prices, Stellar reads and opening confirmations. Encryption and browser proof generation run locally. No transaction is broadcast. |
| Finding a counterparty | Traders exchange codes themselves. There is no order book, automatic matching or automatic pricing. |
| Remaining validation | Local browser wallets were tested. Freighter signing and a full two-hour live oracle outage remain untested. Refunds were checked with local proofs. The prototype uses a development trusted setup and has no independent security audit. |

**Privacy has limits.** Anyone with a request code can read its terms. Share it only with the intended seller. Expiry, deadlines, funding roles and transaction times are public. Deposits and withdrawals reveal wallets and amounts. Sparse activity can make trades linkable. The fee relay and RPC providers can see network metadata.

## Why keep an option private?

- **Some traders hide order size.** [Anand and Chakravarty (2007)](https://doi.org/10.1017/S0022109000002234) found evidence that options traders split orders into smaller trades to blend in with other activity.
- **Trading patterns carry information.** [Researchers studying Bitcoin options on Deribit](https://arxiv.org/abs/2109.02776) found that groups of trades revealed expectations about Bitcoin’s direction. A single put could be a hedge or a bet.
- **Private quotes exist today.** [GRVT](https://github.com/gravity-technologies/api-spec/blob/aa323858ecd4fcb031a2e74bca1a98b454a05576/artifacts/apidocs/schemas/trade.md) leaves trades negotiated through private quote requests out of its public feed.
- **Creating an option can expose its terms.** On Opyn, a [public record](https://github.com/opynfinance/GammaProtocol/blob/master/contracts/core/Controller.sol#L153-L160) links a wallet and quantity to a [token that lists the strike and option type](https://github.com/opynfinance/GammaProtocol/blob/master/contracts/core/Otoken.sol#L20-L36).

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| Clone returns “Repository not found” | Check the signed-in GitHub account and repository access. |
| Friendbot times out | Retry `npm run accounts`. It reuses the saved keys. For a browser wallet choose **Fund XLM**. |
| Live prices unavailable | The app retries every minute. Check [the market feed](http://127.0.0.1:3147/api/markets). A 503 means the server cannot get fresh data. You can explore the calculator and ticket while quotes are paused. |
| Demo stopped or lost connection | Rerun the same command in the same checkout. Keep the existing account and recovery files. If a transaction is pending, check the opening status before retrying. |
| Browser cannot find a vault | Use the same profile and exact URL. `localhost` and `127.0.0.1` have separate storage. After a pending transaction, sync before retrying. |
| Chromium missing | Install it as above or set `CHROME` to a local Chromium executable. Set `ORIGIN` if you change the app URL. |

See the [implementation and deployment guide](docs/guide.md#implementation) for oracle coverage, privacy limits, build verification and redeployment.
