# Trading and development guide

[Quick start](../README.md#run-locally) · [Testnet transactions](../VERIFICATION.md)

Run all commands from the repository root. Use disposable Stellar Testnet accounts and valueless test USD.

## Website

- The landing page at `/` previews six markets. Search all 25 by name or ticker, choose a row to simulate a call or put, and drag the expiry price to see the result. **Edit trade** carries the example terms into a seven-day ticket. **Launch app** opens `/market`.
- The market directory supports asset search, category filters and sorting. Select a market to open its ticket. Trade, private quotes, portfolio and vault are tabs under `/market`. On mobile, **Quotes** opens private quotes.
- Use the pause button beside the theme switch to stop the moving glass, steps and woven loop. The choice persists across pages and reloads. With reduced motion enabled on your device, the artwork stays still and the button is hidden.
- The site defaults to dark mode. The theme switch saves your preference in this browser. Fonts and artwork are served locally. The glass wave in `public/prism.webp` can be regenerated with `node scripts/prism.mjs`.
- The market list, simulator, trade ticket and market picker share one inline SVG sprite in `src/app/market-icons.tsx`. It contains the 16 crypto logos from [Web3 Icons](https://web3icons.io/docs/core/quick-start), eight currency flags from [Circle Flags](https://github.com/HatScripts/circle-flags), and an original gold bullion icon. See [asset credits](../public/market-icons.txt). Using a single sprite avoids sending the selected ticker in an image request.
- Listed markets without an available price remain visible and disabled. New trade requests require a recent oracle history.
- Run `node scripts/layout.mjs --offline` to simulate a price outage and check that quotes stay disabled. Run `node scripts/layout.mjs` against the running server for a read-only browser smoke test. It checks phone and desktop widths, both routes, the mobile menu, the calculator, all 25 market icons, both themes, market data, navigation and the wallet dialog. It needs a fresh price feed and Playwright Chromium. Set CHROME for an existing browser executable or install one with `npx playwright install chromium`.

Run `node scripts/motion.mjs` against the same server to verify the hero, steps, privacy loop and market header. This test checks pause, resume, reload and reduced motion without requiring live prices or wallets.

## Two-wallet walkthrough

1. Use two separate browser profiles. In each, select **Launch app**, then **Connect wallet**, enter a different vault passphrase of at least 10 characters and create a local Testnet wallet or connect an already funded Freighter Testnet account. The local wallet uses Friendbot. If it times out, retry with **Fund XLM**.
2. In **Vault**, claim 10,000 test USD. Shield 1,000 in each browser. Each side needs one available note large enough for its obligation. Save encrypted backups after changing state. The passphrase is required to restore a backup.
3. In the buyer's **Trade** tab, choose the asset, call or put, expiry, strike, exposure, premium and cap. Request a quote. Copy the request from **Private Quotes** and deliver it over an authenticated private channel.
4. In the seller's **Private Quotes** tab, paste the request. Review the seller's risk, quantity and actual expiry. Adjust terms if desired. Send the offer, then copy the reply code to the buyer. Keep the vault and its latest backup. The note is reserved locally until acceptance or the displayed deadline (at most 30 minutes).
5. The buyer opens the reply under **Private Quotes**. Review the final terms carefully, including any changes in quantity or expiry since the request. Acceptance submits both proofs together. Use **Portfolio → Sync** in either wallet. On an interrupted transaction, sync before retrying. Withdrawing an already spent note is rejected on-chain.
6. At expiry either side can choose **Settle privately**. Allow time for the exact five-minute oracle record. If the observation is missing, retry during the two-hour window. After the window a missing record unwinds both payments. The settlement outputs are fixed for both parties. Each can sync and withdraw a full unspent note independently.
7. **Disclosure receipt** exports the chosen trade's plaintext terms and commitment for voluntary sharing. Recompute the commitment using `tradeId` in [src/protocol.ts](../src/protocol.ts) and compare it to the open operation. A receipt cannot prove the identity of a wallet owner. Keep plaintext receipts out of version control.

## Economics

Exposure divided by entry spot sets the base quantity to six decimal places. The displayed multiplier is exposure divided by premium. This ratio describes notional leverage. It cannot predict delta or returns. The negotiated price is the premium. When a seller opens a request, the exact quantity and expiry remain fixed through price and clock updates. Editing exposure recalculates quantity at the current spot. Selecting a duration recalculates expiry. The contract does not price volatility or match orders.

For calls use the positive part of final price minus strike. For puts reverse the subtraction. Multiply by quantity, round down to six USD decimals, then limit the result to the cap. The buyer receives that amount and the seller receives cap plus premium minus that amount. The buyer's net result is payout minus premium. A missing final observation returns the premium to the buyer and the cap to the seller.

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
- The three Circom circuits use Poseidon commitments. A spend proves knowledge of a note among four public candidates. The selected input and spend secret stay in the browser. The proof binds both recipient keys, contract terms, opening deadline and expiry. An exit proof binds the recipient's two 128-bit Stellar key halves. The browser creates proofs locally with snarkjs and sends only public proof data to the fee sponsor.
- The request is a bearer code containing its decryption capability. Anyone with it can read it. Replies use ephemeral P-256 ECDH and AES-GCM. Authenticate the person receiving the code separately. Local storage and recovery files use AES-GCM with a 600,000-round PBKDF2-SHA256 passphrase key. There is one saved vault per origin and deployment. Use a single tab per wallet.
- The [Reflector registry](https://orchestrator-testnet.reflector.network/config) identifies the two USD feeds. The API checks base currency, precision and resolution and reads on-chain update events. Trading requires recent history. The bundled historical chart is for initial display only. The app reads the XLM/USDC pool on Stellar Mainnet for comparison only. All trades and settlement use Testnet. No stock token was verified. The FX and gold scheduler skips weekends and uses a conservative 01:00–21:00 UTC weekday window, without a holiday calendar.
- The registry calls Reflector's historical price for the fixed expiry and stores each observation once. All 25 prices are verifier inputs. Missing records use an out-of-range sentinel until the recovery window closes. The selected index stays private. The relayer queues only the public expiry in `build/expiries`. The keeper retries missing observations. It does not know trade secrets and cannot settle trades. The client can request a batch directly if the keeper is down. Keep the keeper running to capture prices before Reflector rolls off history.
- Privacy has limits. The public chain shows deposit and withdrawal wallets and amounts, candidate sets, proof roles, deadlines, expiry, transaction times, nullifiers and commitments. Sparse traffic can make inputs identifiable. RPC services can link reads including note and nullifier queries. The fee relay sees network metadata. A device compromise or leaked codes or backup passphrase can defeat privacy. There is no network anonymity guarantee.

## Local development

Run `npm run dev -- -H 127.0.0.1 -p 3147` for hot reload. Stop the production server first. Keep `npm run keeper` running separately for browser trades. Use the same checkout as the server so both processes can see `build/expiries`.

The account command writes disposable keys to the ignored file `.env.local` with owner-only permissions on Linux. The Next.js relay uses `SPONSOR_SECRET`. The CLI demo also uses `BUYER_SECRET` and `SELLER_SECRET`. The relay spends sponsor test XLM and has basic single-process rate limiting. Bind it to loopback only.

## Code map

| To change | Start here | What to preserve |
| --- | --- | --- |
| Prices and charts | [Market feeds](../src/markets.ts), [cache](../src/market-cache.ts), [browser refresh](../src/app/use-market-data.ts) | A missing optional feed should leave BTC usable. Cached chart history alone cannot enable trading. |
| Quotes and payouts | [Ticket](../src/ticket.ts), [trade preparation](../src/vault/trades.ts), [protocol](../src/protocol.ts) | Amounts use integer micro-units. The order of trade fields and public signals must match the circuits. |
| Recovery | [Vault model](../src/vault/model.ts), [encryption](../src/privacy.ts), [sync](../src/vault/sync.ts), [browser state](../src/app/use-vault.ts) | Save new secrets before submission. Publish a refreshed balance only after all reads succeed. |
| Stellar transactions | [Contract calls](../src/chain.ts), [sponsor queue](../src/server/relay.ts), [keeper](../src/server/snapshots.ts) | A lost response can mean the network accepted the transaction. Check its status before sending again. |
| Terminal demo | [Trade stages](../scripts/demo.ts), [checkpoints](../scripts/demo-state.ts) | Rerunning the same product resumes its saved state. Keep the recovery file until all payouts are withdrawn. |

Run `npm run test:unit` for the [offline regression tests](../tests), `npm run test:proofs` for the [proof and quote suite](../scripts/test.ts), or `npm run check` for both plus formatting, type checking and the production build. The [browser checks](../README.md#verify-a-trade) use a running server.

## Reproduce the contract build

The quick start uses the existing Testnet deployment. To check the shipped Wasm on Linux with Rust, rustup and Stellar CLI 30.1.0, run the following commands.

```sh
rustup target add wasm32v1-none
bash scripts/build.sh
sha256sum -c SHA256SUMS
cmp contracts/option.wasm contracts/target/wasm32v1-none/release/option.wasm
```

A successful `cmp` prints nothing. This compares your build to the repository artifact. Find the deployment address in [src/deployment.json](../src/deployment.json).

## Reproduce the browser circuits

In a separate clean checkout, install the locked dependencies with `npm ci`. With Bash and GNU coreutils, rebuild the three circuit Wasm files and compare their checksums against the repository.

```sh
COMPILE_ONLY=1 bash scripts/setup.sh
sha256sum -c SHA256SUMS
```

The compile-only flag preserves the proving keys. The checksum check also covers the existing keys. This step does not reproduce the randomness used to create them.

## Deploy a separate Testnet instance

To redeploy, install Stellar CLI 30.1, Rust and the wasm32v1-none target. Run `npm run deploy`, then rebuild the app. The script writes the new address into `src/deployment.json`. Existing notes stay with the old instance. To change the circuits run `npm run setup` in a separate checkout before redeploying. It generates a fresh single-machine development setup and replaces the keys. Never change the prover files under a running deployment.

**Testnet limitations.** This is unaudited software. The setup has no independent ceremony. The vault uses small spend sets, a single-note funding model and no separate recovery service. Simultaneous writes may need retries. Contract data can be archived, Testnet may reset, and the keeper, RPC or oracle can fail. Use a new deployment after a reset. No real funds, production security assurances or regulatory approval are provided.
