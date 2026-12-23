# Option · Testnet verification

22 December 2026 · Stellar Testnet · protocol 30

[Contract deployment](https://stellar.expert/explorer/testnet/tx/f19cc11be76f6b9f91f1e42af51f2b164a315eb88af94ddfd82b206016b61c17) · [Contract details](https://lab.stellar.org/r/testnet/contract/CAALPLRMJWGU6S6FJEHIVCXE67VD7RKMX6DNDNZCKYRMZZ33CX2W7UTM)

Wasm SHA-256 is `4312a9fbb5e4e79bac94fef0d6e32c4a51c8c97d9bfb58c3c2582900344e06eb`. Use `sha256sum -c SHA256SUMS` to check the shipped build artifacts.

## Testnet trades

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

The Next.js production build generated both / and /market. The read-only Chromium test covered 17 viewport widths from 320 to 1600 pixels, the mobile menu and FAQ, the example payoff at both slider endpoints, market filters and sorting, direct market entry, asset selection, browser navigation and the connection dialog. The existing 15-proof test suite passed again. The redesign did not deploy a new contract or initiate new trades. The transaction evidence above is from 22 December.
