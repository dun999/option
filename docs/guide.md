# Trading and development guide

[Quick start](../README.md#run-it) · [Testnet transactions](../VERIFICATION.md)

Run all commands from the repository root. Use disposable Stellar Testnet accounts and valueless test USD.

## Website

- The landing page at `/` previews six markets. Search all 25 by name or ticker, choose a row to simulate a call or put, and drag the expiry price to see the result. **Edit trade** carries the asset and direction into a five-minute ticket at the current price. **Launch app** opens `/market`.
- The market directory supports asset search, category filters and sorting. Select a market to open its ticket. Trade, private quotes, portfolio and vault are tabs under `/market`. On mobile, **Quotes** opens private quotes.
- Use the pause button beside the theme switch to stop the moving glass, steps and woven loop. The choice persists across pages and reloads. With reduced motion enabled on your device, the artwork stays still and the button is hidden.
- The site defaults to dark mode. The theme switch saves your preference in this browser. Fonts and artwork are served locally. The glass wave in `public/prism.webp` can be regenerated with `node scripts/prism.mjs`.
- The market list, simulator, trade ticket and market picker share one inline SVG sprite in `src/app/market-icons.tsx`. It contains the 16 crypto logos from [Web3 Icons](https://web3icons.io/docs/core/quick-start), eight currency flags from [Circle Flags](https://github.com/HatScripts/circle-flags), and an original gold bullion icon. See [asset credits](../public/market-icons.txt). Using a single sprite avoids sending the selected ticker in an image request.
- Listed markets without an available price remain visible and disabled. New trade requests require a recent oracle history.
- Run `node scripts/layout.mjs --offline` to simulate a price outage and check that quotes stay disabled. Run `node scripts/layout.mjs` against the running server for a read-only browser smoke test. It checks phone and desktop widths, both routes, the mobile menu, the calculator, all 25 market icons, both themes, market data, navigation and the wallet dialog. It needs a fresh price feed and Playwright Chromium. Set CHROME for an existing browser executable or install one with `npx playwright install chromium`.

Run `node scripts/motion.mjs` against the same server to verify the hero, steps, privacy loop and market header. This test checks pause, resume, reload and reduced motion without requiring live prices or wallets.

## Two-wallet walkthrough

1. Start the app with `npm run live`. Use two separate browser profiles. In each, select **Launch app**, then **Connect wallet**, and enter a different vault passphrase of at least 10 characters. **Create local Testnet wallet** gets test XLM from Friendbot, claims 10,000 test USD and shields 1,000. If Friendbot times out, retry with **Fund XLM**.
2. To use the Varial extension instead (formerly Freighter), switch it to Testnet, connect an already funded account, then claim test USD and shield 1,000 in **Vault**. Each side needs one available note large enough for its obligation. Save encrypted backups after changing state. The passphrase is required to restore a backup.
3. In the buyer's **Trade** tab, choose **Someone I know**, then the asset, call or put, expiry, strike, exposure, premium and cap. Request a quote. Copy the request from **Private Quotes** and deliver it over an authenticated private channel.
4. In the seller's **Private Quotes** tab, paste the request. Review the seller's risk, quantity and actual expiry. Adjust terms if desired. Send the offer, then copy the reply code to the buyer. Keep the vault and its latest backup. The note is reserved locally until acceptance or the displayed deadline (at most 30 minutes).
5. The buyer opens the reply under **Private Quotes**. Review the final terms carefully, including any changes in quantity or expiry since the request. Acceptance submits both proofs together. Use **Portfolio → Sync** in either wallet. On an interrupted transaction, sync before retrying. Withdrawing an already spent note is rejected on-chain.
6. At expiry either side can choose **Settle privately**. Allow time for the exact five-minute oracle record. If the observation is missing, retry during the two-hour window. After the window a missing record unwinds both payments. The settlement outputs are fixed for both parties. Each can sync and withdraw a full unspent note independently.
7. **Disclosure receipt** exports the chosen trade's plaintext terms and commitment for voluntary sharing. Recompute the commitment using `tradeId` in [src/protocol.ts](../src/protocol.ts) and compare it to the open operation. A receipt cannot prove the identity of a wallet owner. Keep plaintext receipts out of version control.

## Economics

Exposure divided by entry spot sets the base quantity to six decimal places. The displayed multiplier is exposure divided by premium. This ratio describes notional leverage. It cannot predict delta or returns. The negotiated price is the premium. When a seller opens a request, the exact quantity and expiry remain fixed through price and clock updates. Editing exposure recalculates quantity at the current spot. Selecting a duration recalculates expiry.

For calls use the positive part of final price minus strike. For puts reverse the subtraction. Multiply by quantity, round down to six USD decimals, then limit the result to the cap. The buyer receives that amount and the seller receives cap plus premium minus that amount. The buyer's net result is payout minus premium. A missing final observation returns the premium to the buyer and the cap to the seller.

### How the dealer sets a price

[The pricing code](../src/pricing.ts) treats a capped option as one Black–Scholes option bought and another sold at the cap. It measures volatility from the market's recent price history, with a minimum for each kind of asset, and adds 25%. It then adds 0.1% of the exposure, because the oracle price can be a few minutes old, and rounds up to a cent. The ticket runs the same code, so the estimate and the quote differ only if the price moves in between.

[The dealer's limits](../src/dealer/policy.ts) are a payout cap of $1,000, seven days to expiry, and a strike between half and twice the current price. It refuses to quote on a stale price or when the premium would reach the cap. A quote is firm for two minutes. During that time its collateral is reserved, and the dealer deposits more when it runs low.

### What happens if BTC falls 50%?

Suppose BTC starts at $100,000. A buyer pays $100 for a call on 0.01 BTC with a $100,000 strike and a $500 payout cap. That buys $1,000 of exposure for $100, or 10× notional leverage. A drop to $50,000 during the trade leaves it open. The buyer can still lose the entire premium.

| BTC at expiry | Buyer receives | Buyer profit or loss |
| ---: | ---: | ---: |
| $50,000 | $0 | −$100 |
| $110,000 | $100 | $0 |
| $120,000 | $200 | +$100 |
| $200,000 | $500 | +$400 |

The seller receives the balance of the $600 locked at opening. A put pays when the price finishes below the strike. Both products use valueless test USD issued inside the contract.

## Implementation

- The contract in `contracts/option.wasm` combines the vault, options engine, BN254 Groth16 verifier and oracle registry in a single atomic deployment. The public test USD faucet and balances are internal to that deployment. Funding consumes two notes, produces two change commitments and records a trade commitment. Settlement verifies that same commitment and emits two new note commitments. Persistent storage tracks spent nullifiers and prevents duplicate issuance.
- The three Circom circuits use Poseidon commitments. A spend proves knowledge of a note among four public candidates, some of which repeat while the vault holds fewer than four notes. The selected input and spend secret stay in the browser. The proof binds both recipient keys, contract terms, opening deadline and expiry. An exit proof binds the recipient's two 128-bit Stellar key halves. The browser creates proofs locally with snarkjs and sends only public proof data to the fee sponsor.
- The request is a bearer code containing its decryption capability. Anyone with it can read it. Replies use ephemeral P-256 ECDH and AES-GCM. Authenticate the person receiving the code separately. Local storage and recovery files use AES-GCM with a 600,000-round PBKDF2-SHA256 passphrase key. There is one saved vault per origin and deployment. Use a single tab per wallet.
- The [Reflector registry](https://orchestrator-testnet.reflector.network/config) identifies the two USD feeds. The API checks base currency, precision and resolution and reads on-chain update events. Trading requires recent history. The bundled historical chart is for initial display only. The app reads the XLM/USDC pool on Stellar Mainnet for comparison only. All trades and settlement use Testnet. No stock token was verified. The FX and gold scheduler skips weekends and uses a conservative 01:00–21:00 UTC weekday window, without a holiday calendar.
- The contract asks Reflector for its price at the exact expiry and records each market once. For BTC, ETH and XLM it also reads RedStone's ten latest prices and takes the one closest to expiry, up to two hours away. If the two differ by more than 5% of RedStone's price, the contract emits `price_held` and records nothing. Two hours after expiry, a missing or disputed price is recorded as zero, which refunds both traders. All 25 prices are verifier inputs, so the selected market stays private. A price that isn't recorded yet is `u64::MAX`, which no proof accepts.
- The contract emits `trade_opened`, `trade_settled`, `price_recorded` and `price_held`. They repeat public values only.
- The relay queues only the public expiry in `build/expiries`. The keeper asks the relay to record prices 45 seconds after expiry and retries missing ones. It knows no trade secrets and cannot settle trades. The dealer and the browser can also request the recording. Keep the keeper running to capture prices before Reflector's history rolls off.
- The dealer runs the browser's own [trade steps](../src/vault/trades.ts) with a Node prover. It saves its secrets in `build/dealer-<contract>.json` before it answers, reserves one note per quote, and settles its trades 45 seconds after expiry with retries that back off to ten minutes. It settles through the relay, so its account never appears on a trade.
- Privacy has limits. The public chain shows deposit and withdrawal wallets and amounts, candidate sets, proof roles, deadlines, expiry, transaction times, nullifiers and commitments. Sparse traffic can make inputs identifiable. RPC services can link reads including note and nullifier queries. The fee relay sees network metadata. A device compromise or leaked codes or backup passphrase can defeat privacy. There is no network anonymity guarantee.

## Local development

`npm run live` runs the production build. For hot reload, run `npm run accounts` once, then start each process in its own terminal from the same folder:

```sh
npm run dev -- -H 127.0.0.1 -p 3147
npm run keeper
npm run dealer
```

`npm run accounts` writes disposable keys to the ignored file `.env.local`, readable only by you. It adds missing keys and never replaces one. The relay signs with `SPONSOR_SECRET` and the dealer with `DEALER_SECRET`. The terminal demo also uses `BUYER_SECRET` and `SELLER_SECRET`.

| Variable | Used by | Default |
| --- | --- | --- |
| `HOST`, `PORT` | `npm run live` | `127.0.0.1`, `3147` |
| `ORIGIN` | Keeper, dealer and browser checks, to find the app | `http://127.0.0.1:3147` |
| `DEALER_PORT` | The dealer | `3148` |
| `DEALER_URL` | The app, to find the dealer | `http://127.0.0.1:3148` |
| `CHROME` | Browser checks | Playwright's Chromium |
| `VARIAL` | `npm run browser:varial`, to load the unpacked extension | None |

## Test with the Varial wallet

Varial is the browser extension formerly called Freighter. This test uses the real one on Testnet:

1. Start the app with `npm run live` and install a browser with `npx playwright install chromium`.
2. Download the latest `build-*.zip` from [Varial's releases](https://github.com/stellar/freighter/releases) and unzip it.
3. Run `VARIAL=/path/to/the/folder npm run browser:varial`. A new browser window opens.
4. In that window, create a wallet, switch it to **Test Net** and choose **Fund with Friendbot**. Never import a real wallet.

The script then declines a connection and a signature, approves both, shields $1,000, trades with the dealer and withdraws the change. It never handles the wallet's password.

## Host it

`npm run live` needs a machine that stays on, because the keeper and the dealer must run between visits. A serverless platform isn't enough. Use any small server with Node.js, a persistent disk for `.env.local` and `build/`, and a proxy that provides HTTPS and passes the `Host` header on. Browsers allow the encryption that Option uses only over HTTPS or on `localhost`.

Set `HOST=0.0.0.0` only if the proxy runs on another machine. The dealer listens on the local machine only, and the app forwards requests to it. The relay accepts 30 requests a minute in total and pays fees in test XLM, so keep it on Testnet.

## Code map

| To change | Start here | What to preserve |
| --- | --- | --- |
| Prices and charts | [Market feeds](../src/markets.ts), [cache](../src/market-cache.ts), [browser refresh](../src/app/use-market-data.ts) | A missing optional feed should leave BTC usable. Cached chart history alone cannot enable trading. |
| Wallets | [Varial extension](../src/vault/varial.ts), [local wallet](../src/vault/wallet.ts) | Most extension calls wait forever when it is missing, so check for it first. |
| Quotes and payouts | [Ticket](../src/ticket.ts), [trade preparation](../src/vault/trades.ts), [protocol](../src/protocol.ts) | Amounts use integer micro-units. The order of trade fields and public signals must match the circuits. |
| The dealer | [Limits and quotes](../src/dealer/policy.ts), [inventory and settlement](../src/dealer/dealer.ts), [pricing](../src/pricing.ts), [process](../scripts/dealer.ts) | Two quotes never share a note. Save the seller's secrets before replying. |
| The ledger view | [Transaction decoder](../src/evidence.ts), [comparison](../src/app/chain-view.tsx) | Read values from the submitted transaction, never from the saved trade. |
| Recovery | [Vault model](../src/vault/model.ts), [encryption](../src/privacy.ts), [sync](../src/vault/sync.ts), [browser state](../src/app/use-vault.ts) | Save new secrets before submission. Publish a refreshed balance only after all reads succeed. |
| Stellar transactions | [Contract calls](../src/chain.ts), [sponsor queue](../src/server/relay.ts), [keeper](../src/server/snapshots.ts) | A lost response can mean the network accepted the transaction. Check its status before sending again. |
| The contract | [Interface](../contracts/src/lib.rs), [oracle](../contracts/src/oracle.rs), [errors](../contracts/src/error.rs), [tests](../contracts/src/test.rs) | Terms never reach storage or events. Append error codes and [explain them](../src/contract-errors.ts). |
| Terminal demo | [Trade stages](../scripts/demo.ts), [checkpoints](../scripts/demo-state.ts) | Rerunning the same product resumes its saved state. Keep the recovery file until all payouts are withdrawn. |

Run `npm run test:unit` for the [offline regression tests](../tests), `npm run test:proofs` for the [proof and quote suite](../scripts/test.ts), or `npm run check` for both plus formatting, type checking and the production build. The [browser checks](../README.md#tests) use a running server.

## Reproduce the contract build

The quick start uses the existing Testnet deployment. To rebuild its Wasm from source, install [rustup](https://rustup.rs) and Stellar CLI 30.1.0, then run:

```sh
bash scripts/build.sh
git diff --exit-code SHA256SUMS contracts/option.wasm
```

No output from the second command means that your build matches the shipped file byte for byte. rustup installs the compiler version from [rust-toolchain.toml](../contracts/rust-toolchain.toml). Another version produces a different hash.

To compare it with the deployed contract, download that Wasm and hash it. The address is in [src/deployment.json](../src/deployment.json).

```sh
stellar contract fetch --network testnet --id "$(node -p 'require("./src/deployment.json").id')" --out-file build/deployed.wasm
cmp build/deployed.wasm contracts/option.wasm
```

## Reproduce the browser circuits

In a separate clean checkout, install the locked dependencies with `npm ci`. With Bash and GNU coreutils, rebuild the three circuit Wasm files and compare their checksums against the repository.

```sh
COMPILE_ONLY=1 bash scripts/setup.sh
sha256sum -c SHA256SUMS
```

The compile-only flag preserves the proving keys. The checksum check also covers the existing keys. This step does not reproduce the randomness used to create them.

## Deploy a separate Testnet instance

To redeploy, install rustup and Stellar CLI 30.1.0. Run `npm run deploy`, then rebuild the app. The script writes the new address into `src/deployment.json`. Existing notes stay with the old instance. To change the circuits run `npm run setup` in a separate checkout before redeploying. It generates a fresh single-machine development setup and replaces the keys. Then run `npm run fixture` so that the contract tests use matching proofs. Never change the prover files under a running deployment.

**Testnet limitations.** This is unaudited software. The setup has no independent ceremony. The vault uses small spend sets, a single-note funding model and no separate recovery service. Simultaneous writes may need retries. Contract data can be archived, Testnet may reset, and the keeper, RPC or oracle can fail. Use a new deployment after a reset. No real funds, production security assurances or regulatory approval are provided.
