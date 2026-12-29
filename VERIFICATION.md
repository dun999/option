# Option · Testnet verification

22–23 December 2026 · Stellar Testnet · protocol 30

[Contract deployment](https://stellar.expert/explorer/testnet/tx/f19cc11be76f6b9f91f1e42af51f2b164a315eb88af94ddfd82b206016b61c17) · [Contract details](https://lab.stellar.org/r/testnet/contract/CAALPLRMJWGU6S6FJEHIVCXE67VD7RKMX6DNDNZCKYRMZZ33CX2W7UTM)

Wasm SHA-256 is `4312a9fbb5e4e79bac94fef0d6e32c4a51c8c97d9bfb58c3c2582900344e06eb`. Use `sha256sum -c SHA256SUMS` to check the shipped build artifacts.

## Fresh clone checks

The first run on 23 December 2026 used a fresh clone of [the original submission](https://github.com/dun999/option/commit/ac63118e71a69e132e4ce2ca6815a523dda44adb) from GitHub on Linux with Node 22.23.2 and npm 10.9.8. It used `npm ci`, fresh Friendbot accounts and the existing Testnet deployment. The two CLI trades used separate buyer and seller keys, a fee sponsor, 0.025 BTC, a 100 test USD premium and 500 test USD of collateral. The terms below are intentionally disclosed for these disposable trades.

| Trade | Expiry UTC | Strike | BTC/USD at expiry | Buyer received | Seller received | Settled by |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| Call | 14:25 | 40,000 | 46,746.366691 | 168.659167 | 431.340833 | Buyer |
| Put | 14:30 | 52,000 | 46,712.723898 | 132.181902 | 467.818098 | Seller |

| Step | Call ledger | Put ledger |
| --- | ---: | ---: |
| Open | [6402412](https://stellar.expert/explorer/testnet/tx/df75e40f7af7c48fcb83aec7a33b3e6bf547f15f6ca3212f2acebaac15994e7b) | [6402470](https://stellar.expert/explorer/testnet/tx/79960e1cd78a063e44a300528fb03d7c80c076565849f713e336bb64c9aeb5d7) |
| Oracle snapshot | [6402458](https://stellar.expert/explorer/testnet/tx/532e585d6d08df47bb2e93a7369d4e213621778291b93cfd7e760d484128fe4b) | [6402530](https://stellar.expert/explorer/testnet/tx/fbf6fba4aec3d5cbf26e75d8681e49a0345c9cd9391894b59efba9e767169965) |
| Settle | [6402462](https://stellar.expert/explorer/testnet/tx/05eaa9c76ab6315b3759aa5531a7faeb9320ce1c74d03187cde3584b78a48c6d) | [6402534](https://stellar.expert/explorer/testnet/tx/a282ab5fae53b24ffff9cf801c3e9d47e9b8ff8819c869d1959e93bd4c0ba73f) |
| Buyer withdrawal | [6402464](https://stellar.expert/explorer/testnet/tx/6863f30d508e40831748c9ebd5f60c97945a5ece3bb83cc42a02b66f58143e2e) | [6402536](https://stellar.expert/explorer/testnet/tx/4f6f3afcf9af1d0274f9337726189d9f76e09444c99ae96f3091d0151ef84403) |
| Seller withdrawal | [6402465](https://stellar.expert/explorer/testnet/tx/44cf8b0c2b140c18136d98bc039a4bcecd156926ef3541c4609eef347243e92f) | [6402537](https://stellar.expert/explorer/testnet/tx/c69b60c00d6f1056260fb46b97c64d00d74058ae9fcd092b9da62276fd0382a3) |

All ten transactions returned `SUCCESS` via Testnet RPC. Each transaction targeted the deployed contract. Each settlement commitment matched its opening and each expiry matched the sampled timestamp. Both distributions totaled 600 test USD. The negative checks used transaction simulations. The early-settlement simulation used a placeholder proof. The [contract](contracts/src/lib.rs) checks ledger time before verification.

### Repeat the public check

After `npm ci`, run these read-only commands while the transactions are in RPC history. They need no wallet. Each checks the target contract and prints the ledger, method and argument sizes.

```sh
npm run inspect -- df75e40f7af7c48fcb83aec7a33b3e6bf547f15f6ca3212f2acebaac15994e7b 05eaa9c76ab6315b3759aa5531a7faeb9320ce1c74d03187cde3584b78a48c6d
npm run inspect -- 79960e1cd78a063e44a300528fb03d7c80c076565849f713e336bb64c9aeb5d7 a282ab5fae53b24ffff9cf801c3e9d47e9b8ff8819c869d1959e93bd4c0ba73f
```

Expect two 256-byte proofs and two 10-scalar vectors at opening. Settlement takes one 256-byte proof and five scalars. If the RPC has aged out the record, use the hashes printed by a fresh [CLI demo](README.md#run-a-live-trade-in-the-terminal).

### Second clean checkout

A second clone used [the revised code](https://github.com/dun999/option/commit/3051425680f420eede291abc4d43a7c4062b3a2a) from GitHub with no local keys or dependencies. The quote regression test crosses a five-minute boundary while the spot price changes. An untouched seller reply now retains the exact quantity and timestamp.

- `npm ci`, `npm test`, the TypeScript check and the Next.js production build passed. The install warns that `@stellar/freighter-api` is deprecated. The revised lockfile returned zero findings from `npm audit` on this run.
- Chromium passed both routes at 17 widths. Two isolated local wallets claimed test USD, shielded funds, exported and restored encrypted backups, exchanged a request and offer, opened a position and synced. The browser test ends at opening. Three browser funding proofs took 613, 480 and 503 ms.
- The [Rust build and Circom rebuild](docs/guide.md#reproduce-the-contract-build) matched the shipped Wasm files byte for byte. Both checkouts use the same contract and circuit sources.
- Both `/` and `/market` returned HTTP 200. The market endpoint returned price history for 24 of 25 listed markets and an XLM/USDC comparison. MATIC had no history at the time of the check.

### Interrupted transactions and retries

A third live trade tested interruption after opening. The process stopped after the [call opened](https://stellar.expert/explorer/testnet/tx/ea868be5f5c4c2d2bd330fbfd711cd277f12b4e96236a6359a1bbb07362f2abe). Rerunning `npm run demo -- call` reused the original 14:35 UTC expiry, recorded the [oracle batch](https://stellar.expert/explorer/testnet/tx/d166a96b383a08d8f4d5d272c3959c838ac899d0199408dabe759e1281431af0) and [settled once](https://stellar.expert/explorer/testnet/tx/3ac55aa5eceff7b234d14e8836f7381ab8033902b5ecdcf7b063674f4774a1dd). After the [buyer withdrew 162.459504 test USD](https://stellar.expert/explorer/testnet/tx/0410f22016c8bb6dd4058046f94af6f47551d080cd6dabd0de20cb55ef6bd102), a temporary account lookup failure interrupted the seller check. The next run skipped the spent buyer note and [withdrew 437.540496 test USD for the seller](https://stellar.expert/explorer/testnet/tx/978b149a23611e0b51d8040ed82175ec032e6e4b012a2358d370337babd9c09f). Both credits add up to 600 test USD.

A recheck of the completed put briefly failed on a Testnet RPC read. Rerunning the command recovered both payout amounts without sending another withdrawal. A follow-up test interrupted two consecutive read requests in the CLI. Both retries ran, the third read succeeded and the same put completed with 600 test USD accounted for. A second test interrupted the account lookup used in a simulation and a subsequent contract read. Both recovered without sending a transaction. The retry helper covers read-only calls and simulations. It never resubmits a signed transaction.

## Earlier Testnet trades · 22 December 2026

The following terms are disclosed for these disposable demos. Each position represented 0.025 BTC, with a 100 test USD premium and a 500 test USD cap. Independent buyer and seller accounts funded both trades. A separate sponsor submitted the two funding proofs atomically. The call was settled by the buyer and the put by the seller to demonstrate independent settlement. Direct submission reveals the fee payer's wallet. The browser uses the relay by default.

| Product | Expiry UTC | Strike | BTC/USD at expiry | Buyer credit | Seller credit | Total |
|---|---|---:|---:|---:|---:|---:|
| Call | 12:20 | 40,000 | 45,369.364691 | 134.234117 | 465.765883 | 600 |
| Put | 12:25 | 52,000 | 45,387.379047 | 165.315523 | 434.684477 | 600 |

**Call** · [Open](https://stellar.expert/explorer/testnet/tx/8529f210fcc955442541d40899b79ad2c91bd7ff6fbee4f68247ed7f0962e46f) · [Oracle batch](https://stellar.expert/explorer/testnet/tx/bd1ae4e837c57c5f7f06094114cbcad6ba6d9552476d4b70b4366b62dc6f8ba6) · [Settle](https://stellar.expert/explorer/testnet/tx/8d1ffe7476510c1ac89e78b0ccb4f6b650dac8712a1b94209b0f34745c3fa9ab) · [Buyer withdrawal](https://stellar.expert/explorer/testnet/tx/b6e3c1169a1991632252e09b4db29e4b659fbfd05b8f8ea4524ee6e4a3354c78) · [Seller withdrawal](https://stellar.expert/explorer/testnet/tx/f83b78021d1d00d55c5d0fafbf90fbedef41a65a1f6722dd39810616b933c928)

**Put** · [Open](https://stellar.expert/explorer/testnet/tx/cea43b72a5f03700c6cec3a6fb9409fed50705f8fae4aac459272bce5b74da00) · [Oracle batch](https://stellar.expert/explorer/testnet/tx/567178e2cc255ccc8c9149a9ae3d16c6971a520a8e59fb76ac61adfd1964ac62) · [Settle](https://stellar.expert/explorer/testnet/tx/a94c788cacd19ef677f1f00d2170fd6b0468a2f1369309c6e16fb5b4290f8d2f) · [Buyer withdrawal](https://stellar.expert/explorer/testnet/tx/1654c7c6c7566f8b90204398e7c40c6f80430b595c0dd58bc5dbdf25e989f84d) · [Seller withdrawal](https://stellar.expert/explorer/testnet/tx/82b33c873ee2fadea3a88e4df06d26ef82463774c79490ada1315aecfb7cb5d1)

The demonstrations use accelerated, five-minute-aligned expiry boundaries. Normal browser quotes start at one hour. The original development deployment failed withdrawal because the wallet key offset in Stellar's address encoding was incorrect. All results above use the corrected instance. Assets on the earlier instance are valueless and were not migrated.

## Checks performed

- Both Testnet runs rejected altered funding inputs, a second opening, premature settlement, repeat settlement, redirection to the other wallet and withdrawal replay during simulation. Each successful withdrawal was confirmed by RPC.
- Each public opening contained two 256-byte proofs and two vectors of ten field elements. Each settlement contained a single 256-byte proof and five field elements. Decoding all four envelopes confirmed the contract target and argument shapes. Funding roles, expiry, deadline, commitments, nullifiers and spend candidates are public. These checks do not establish unlinkability.
- A [historical observation batch](https://stellar.expert/explorer/testnet/tx/c1821c8af7a79117cee4f7a65e841533239e1347cab172468ef0603ff7b0392f) older than two hours returned a valid BTC price and a zero marker for missing MATIC. Local proof tests verified the refund outputs for both option types. A two-hour outage was not induced on a live trade.
- The circuit suite checked the requested numerical example, 500 randomized conservation cases, 15 valid proofs with modified-signal rejection, the unavailable-price sentinel, insufficient funds, FX weekend scheduling, message tampering and encrypted restore.
- Two isolated Chromium sessions used disposable local wallets to claim credits, shield funds, export and restore encrypted backups, exchange a quote, open a position and confirm both portfolios. The extension-specific Freighter signing flow was not exercised. Desktop and mobile layouts were inspected.
- Production Next.js build and npm audit passed. Testnet RPC data and explorer links can disappear after retention windows or network resets.

## Measurements

Browser funding proof generation took 584, 469 and 482 ms on this machine, including initial loading on the first run. The simulated transaction instruction budgets were approximately 85.0–85.2 million for atomic funding with two proofs, 77.6–77.7 million for settlement, and 39.5 million for a withdrawal. These figures include contract and storage work. They are neither a verifier-only benchmark nor a guarantee of future network capacity.

## Remaining validation

Exercise Freighter manually, test long-running keeper and storage restoration behavior across the maximum expiry, and assess leakage under realistic traffic. Independent reviews of the contracts, circuits, browser storage, oracle availability and setup process are needed before considering any production use. Do not fund this build with real assets.

## Website redesign checks · 23 December 2026

The Next.js production build generated both / and /market. The read-only Chromium test covered 17 viewport widths from 320 to 1600 pixels, the mobile menu and FAQ, the example payoff at both slider endpoints, market filters and sorting, direct market entry, asset selection, browser navigation and the connection dialog. The existing 15-proof test suite passed again. The redesign did not deploy a new contract or initiate new trades. The earlier trades document the pre-redesign deployment. The fresh clone checks above exercised the redesigned app.
