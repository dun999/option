# Option

Private, capped, cash-settled calls and puts on Stellar Testnet. The buyer prepays the premium. The seller posts the full cap. Neither leg has a liquidation path. The entire premium can be lost. **Use disposable Testnet keys only.** The contract implements its own nontransferable test USD balances. There is no redemption or real USDC.

[Inspect the deployed Soroban contract](https://lab.stellar.org/r/testnet/contract/CAALPLRMJWGU6S6FJEHIVCXE67VD7RKMX6DNDNZCKYRMZZ33CX2W7UTM) · [Verification report](VERIFICATION.md)

## Run locally

Use Node 22.23 or newer and npm. The included circuits, keys and browser prover match the deployed instance. No compilation or wallet extension is required to try the browser with a disposable local wallet.

```sh
npm ci
npm run accounts
npm run build
npm start -- -H 127.0.0.1 -p 3147
```

Open [the landing page](http://127.0.0.1:3147/) or go directly to [markets](http://127.0.0.1:3147/market). In another terminal in the same folder, run `npm run keeper` and leave it running across expiry. For development use `npm run dev -- -H 127.0.0.1 -p 3147` instead of the production build and start commands.

The account command creates three dedicated keys in a mode-600 ignored `.env.local` file and requests Testnet XLM from Friendbot. It reuses this file on retries. Never copy an existing wallet seed into it. The Next.js relay only needs SPONSOR_SECRET. BUYER_SECRET and SELLER_SECRET are for the CLI demo. Keep the server local. It spends sponsor test XLM and has basic single-process rate limiting.

## Website

- The landing page at `/` previews six markets. Search all 25 by name or ticker, choose a row to simulate a call or put, and drag the expiry price to see the result. **Edit trade** carries the example terms into a seven-day ticket. **Launch app** opens `/market`.
- The market directory supports asset search, category filters and sorting. Select a market to open its ticket. Trade, private quotes, portfolio and vault are tabs under `/market`. On mobile, **Quotes** opens private quotes.
- The site defaults to dark mode. The theme switch saves your preference in this browser. Fonts and artwork are served locally. The glass wave in `public/prism.webp` can be regenerated with `node scripts/prism.mjs`.
- The market list, simulator, trade ticket and market picker share one inline SVG sprite in `src/app/market-icons.tsx`. It contains the 16 crypto logos from [Web3 Icons](https://web3icons.io/docs/core/quick-start), eight currency flags from [Circle Flags](https://github.com/HatScripts/circle-flags), and an original gold bullion icon. See [asset credits](public/market-icons.txt). Using a single sprite avoids sending the selected ticker in an image request.
- Listed markets without an available price remain visible and disabled. New trade requests require a recent oracle history.
- Run `node scripts/layout.mjs` against the running server for a read-only browser smoke test. It checks phone and desktop widths, both routes, the mobile menu, the calculator, all 25 market icons, both themes, market data, navigation and the wallet dialog. It needs a fresh price feed and Playwright Chromium. Set CHROME for an existing browser executable or install one with `npx playwright install chromium`.

## Two-wallet walkthrough

1. Use two separate browser profiles. In each, select **Launch app**, then **Connect wallet**, enter a different vault passphrase and create a local Testnet wallet or connect an already funded Freighter Testnet account. The local wallet uses Friendbot. If it times out, retry with **Fund XLM**.
2. In **Vault**, claim 10,000 test USD. Shield 1,000 in each browser. Each side needs one available note large enough for its obligation. Save encrypted backups after changing state. The passphrase is required to restore a backup.
3. In the buyer's **Trade** tab, choose the asset, call or put, expiry, strike, exposure, premium and cap. Request a quote. Copy the request from **Private Quotes** and deliver it over an authenticated private channel.
4. In the seller's **Private Quotes** tab, paste the request. Review the seller's risk, quantity and actual expiry. Adjust terms if desired. Send the offer, then copy the reply code to the buyer. Keep the vault and its latest backup. The note is reserved locally until acceptance or the 30-minute deadline.
5. The buyer opens the reply under **Private Quotes**. Review the final terms carefully, including any changes in quantity or expiry since the request. Acceptance submits both proofs together. Use **Portfolio → Sync** in either wallet. On an interrupted transaction, sync before retrying. Withdrawing an already spent note is rejected on-chain.
6. At expiry either side can choose **Settle privately**. Allow time for the exact five-minute oracle record. If the observation is missing, retry during the two-hour window. After the window a missing record unwinds both payments. The settlement outputs are fixed for both parties. Each can sync and withdraw a full unspent note independently.
7. **Disclosure receipt** exports the chosen trade's plaintext terms and commitment for voluntary sharing. Recompute the commitment using tradeId in src/protocol.ts and compare it to the open operation. A receipt does not prove the identity of a wallet owner.

## Economics

Exposure divided by entry spot sets the base quantity to six decimal places. The displayed multiplier is exposure divided by premium, not an estimate of delta or guaranteed return. The negotiated price is the premium. The contract does not price volatility or match orders.

For calls use the positive part of final price minus strike. For puts reverse the subtraction. Multiply by quantity, round down to six USD decimals, then limit the result to the cap. The buyer receives that amount and the seller receives cap plus premium minus that amount. The buyer's net result is payout minus premium. A missing final observation returns the premium to the buyer and the cap to the seller.

## Implementation

- The optimized contract in contracts/option.wasm combines the vault, options engine, BN254 Groth16 verifier and oracle registry in a single atomic deployment. The public test USD faucet and balances are internal to that deployment. Funding consumes two notes, produces two change commitments and records a trade commitment. Settlement verifies that same commitment and emits two new note commitments. Persistent storage tracks spent nullifiers and prevents duplicate issuance.
- The three Circom circuits use Poseidon commitments. A spend proves knowledge of a note among four public candidates. The selected input and spend secret stay in the browser. The proof binds both recipient keys, contract terms, opening deadline and expiry. An exit proof binds the recipient's two 128-bit Stellar key halves. The browser creates proofs locally with snarkjs and sends only public proof data to the fee sponsor.
- The request is a bearer code containing its decryption capability. Anyone with it can read it. Replies use ephemeral P-256 ECDH and AES-GCM. Authenticate the person receiving the code separately. Local storage and recovery files use AES-GCM with a 600,000-round PBKDF2-SHA256 passphrase key. There is one saved vault per origin and deployment. Use a single tab per wallet.
- The [Reflector registry](https://orchestrator-testnet.reflector.network/config) identifies the two USD feeds. The API checks base currency, precision and resolution and reads on-chain update events. Trading requires recent history. The bundled historical chart is for initial display only. The XLM/USDC pool is a read-only comparison on Discover. No stock token was verified. The FX and gold scheduler skips weekends and uses a conservative 01:00–21:00 UTC weekday window, without a holiday calendar.
- The registry calls Reflector's historical price for the fixed expiry and stores each observation once. All 25 prices are verifier inputs. Missing records use an out-of-range sentinel until the recovery window closes. The selected index stays private. The relayer queues only the public expiry in build/expiries. The keeper retries missing observations. It does not know trade secrets and cannot settle trades. The client can request a batch directly if the keeper is down. Keep the keeper running to capture prices before Reflector rolls off history.
- Privacy has limits. The public chain shows deposit and withdrawal wallets and amounts, candidate sets, proof roles, deadlines, expiry, transaction times, nullifiers and commitments. Sparse traffic can make inputs identifiable. RPC services can link reads including note and nullifier queries. The fee relay sees network metadata. A device compromise or leaked codes or backup passphrase can defeat privacy. There is no network anonymity guarantee.

## Verification and deployment

```sh
npm test
npm run demo -- call
npm run demo -- put
```

Run the demos sequentially. Each creates a trade for a near five-minute boundary and waits for the feed before settling and withdrawing. The test runner retains private resume data under build/demo-call.json and build/demo-put.json. Rerun the same command to resume. Move completed files to a secure location for a fresh run. Do not publish build or .env.local.

For browser tests, install Chromium with `npx playwright install chromium` or set CHROME to its executable. Start the app, then run `npm run bench` and `npm run browser`. ORIGIN defaults to http://localhost:3147. The browser test uses disposable local wallets and opens a live Testnet position. Use `npm run inspect -- HASH` to inspect a public open or settle transaction.

To redeploy, install Stellar CLI 30.1, Rust and the wasm32v1-none target. Run `npm run deploy`, then rebuild the app. The script writes the new address into src/deployment.json. Existing notes stay with the old instance. To change the circuits run `npm run setup` in a separate checkout before redeploying. It generates a fresh single-machine development setup and replaces the keys. Never change the prover files under a running deployment.

**Testnet limitations.** This is unaudited software. The setup has no independent ceremony. The vault uses small spend sets, a single-note funding model and no separate recovery service. Simultaneous writes may need retries. Contract data can be archived, Testnet may reset, and the keeper, RPC or oracle can fail. Use a new deployment after a reset. No real funds, production security assurances or regulatory approval are provided.
