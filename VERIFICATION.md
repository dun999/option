# Testnet verification

30 December 2026 · Stellar Testnet

| | |
| --- | --- |
| Contract | [`CAFYURSAWGORJF4EKVSTL7ZB3P7VK4JS7O5OQ7EWS7KZSUKFE7ZL4UKX`](https://lab.stellar.org/r/testnet/contract/CAFYURSAWGORJF4EKVSTL7ZB3P7VK4JS7O5OQ7EWS7KZSUKFE7ZL4UKX) |
| Deployment | [Transaction](https://stellar.expert/explorer/testnet/tx/723a10f33fc415042b92f28c71a54a71378405d48dc15765e00e82f86cecd18e) |
| Wasm SHA-256 | `2bd67ec7007910b02ac1ab9f96c630c1cf149a3f753ce2610d5a58e6bec37cf6` |

We downloaded the deployed Wasm and its hash matched `contracts/option.wasm` and the build from source. `sha256sum -c SHA256SUMS` checks the shipped files. [Rebuild it yourself](docs/guide.md#reproduce-the-contract-build).

## Recorded trades

`npm run demo` traded with separate buyer, seller and sponsor accounts. Each trade covers 0.025 BTC for a $100 premium and a $500 cap. The call was settled by the buyer and the put by the seller. We disclose the terms so that you can check them.

| BTC | Strike | Price at expiry | Open | Prices | Settle | Buyer withdrew | Seller withdrew |
| --- | ---: | ---: | --- | --- | --- | ---: | ---: |
| Put | $52,000 | $48,625.748725 | [6517966](https://stellar.expert/explorer/testnet/tx/1312ca0ff94bf956f444014eef12bb87062f1c2db5e9ee5b2e11b68491281ec9) | [6518030](https://stellar.expert/explorer/testnet/tx/8c06d4a6fb132df628e3eee9cf2ddf9ea6bde81bfec2bc7e2460ae470be829ca) | [6518033](https://stellar.expert/explorer/testnet/tx/ecf468cbc0390cc738bc52e456fc3775df6f8de763512c264c74ad18c662ee73) | [84.356281](https://stellar.expert/explorer/testnet/tx/81470aff45a45689f44d6af7ea52a69eca107ab4c138524d7249f62109c84a25) | [515.643719](https://stellar.expert/explorer/testnet/tx/67a0aceb0cf43566f5da1ab5dc6c3d39725b97b578fe0a16eeca1df4fa89d77b) |
| Call | $40,000 | $48,605.510964 | [6517924](https://stellar.expert/explorer/testnet/tx/6d9dc3a609ea719befbe8f1fb60fac613f9c7ea9388321c275813f6b805a1182) | [6517958](https://stellar.expert/explorer/testnet/tx/e382809a34bd4ee4b5ea97eafe6bcbe7e518b884c3921b3da1ea615828ffc3d8) | [6517961](https://stellar.expert/explorer/testnet/tx/64157c49c526bdf59c41f891512d0184210157a13fc3ab0f842a3a5e425faa9c) | [215.137774](https://stellar.expert/explorer/testnet/tx/4de204092abcd93069a241807bc124d6ab4040f28df992f3428d30a84c3e3e65) | [384.862226](https://stellar.expert/explorer/testnet/tx/829c7dc123eaac42b3ebe76dc6d0f1916c113b5e3e7a0709bf08aaa4482ab550) |

The put pays `(52,000 − 48,625.748725) × 0.025`, rounded down to six decimals: **84.356281**. The seller receives the rest of the $600 that both sides locked. Links under **Open**, **Prices** and **Settle** show ledger numbers.

Before and after each step, the demo simulated an attack and checked the contract's error code:

| Attack | Contract error | Call | Put |
| --- | --- | :---: | :---: |
| Change a public value in a valid proof | `InvalidProof` | Refused | Refused |
| Open the same trade twice | `TradeExists` | Refused | Refused |
| Settle before expiry | `NotExpired` | Refused | Refused |
| Settle twice | `TradeNotOpen` | Refused | Refused |
| Send a withdrawal to the other trader | `WrongRecipient` | Refused twice | Refused twice |
| Withdraw the same note twice | `NoteSpent` | Refused twice | Refused twice |

These were simulations against the deployed contract, so they left no transactions.

## Oracle check

The contract recorded prices at three expiries: [06:45](https://stellar.expert/explorer/testnet/tx/5c1b026f6cb9d937301e73f19d4cce87fb9d0c69e64c0a7c50b327205fc402f6), [06:50](https://stellar.expert/explorer/testnet/tx/e382809a34bd4ee4b5ea97eafe6bcbe7e518b884c3921b3da1ea615828ffc3d8) and [06:55](https://stellar.expert/explorer/testnet/tx/8c06d4a6fb132df628e3eee9cf2ddf9ea6bde81bfec2bc7e2460ae470be829ca) UTC. Each transaction emitted 23 `price_recorded` events. BTC, ETH and XLM were confirmed by both Reflector and RedStone, and 20 markets by Reflector alone. Reflector had no price for DAI and MATIC, so both stayed pending.

No real dispute between the oracles happened during these runs. The Rust tests cover disputes, stale prices and refunds with mock oracles.

## Browser trades with the dealer

A script followed [the README's steps](README.md#make-a-trade) in headless Chromium on the live Testnet app. Each run started from a fresh clone with new accounts, `npm ci` and `npm run live`. The default ticket is a five-minute BTC call with a $100 cap.

| Run | Strike | Size | Premium | Open | Settle | BTC at expiry | Buyer received |
| --- | ---: | ---: | ---: | --- | --- | ---: | ---: |
| 1 | $48,605.51 | 0.205738 | $17.94 | [6518005](https://stellar.expert/explorer/testnet/tx/3cb7d042aeec93f5a42ff7cbb5f775356f8e171f40a8220507bcea4fbde88058) | [6518081](https://stellar.expert/explorer/testnet/tx/a9c37f88e20bd5b0698ba70ec8195bcd425c159857993931329f22fd9bda25fe) | $48,627.131542 | $4.448372 |
| 2 | $48,625.75 | 0.205652 | $18.01 | [6518064](https://stellar.expert/explorer/testnet/tx/182c728d7ee83474b890951542d870c488c883004be3422d54542fb6eb640877) | [6518140](https://stellar.expert/explorer/testnet/tx/14d7ee767394c8c551c2eb51f9624c9486f45e253a477fc05a1f49d09bd8a097) | $48,553.046260 | $0 |
| 3 | $48,627.13 | 0.205647 | $19.40 | [6518099](https://stellar.expert/explorer/testnet/tx/9f67fb8a254f0dc9e5d17c2b2feed1e6f26c78ac24e89562513ed34845aa6789) | [6518200](https://stellar.expert/explorer/testnet/tx/b68449efc284eba7b1ab5e016f9777ecc925e4177082e3740cab0c3fb498c91e) | $48,564.812113 | $0 |

Creating a wallet took 14 to 18 seconds, a firm quote 3 to 5, and opening the trade 5 to 8. The dealer settled about a minute after expiry each time, and the page updated without a reload. The browser reported no errors. In a separate run, a new wallet withdrew a $1,000 note to its public balance in five seconds.

The first two runs found two problems. Run 3 used the fixed version:

- A dealer's deposit failed when another note reached the vault between its simulation and execution ([transaction](https://stellar.expert/explorer/testnet/tx/82eef5b119d254260f404dbd69d51e3d1f80d4a409697c42ca8798d40d291131)). It had declared 828 bytes of writes and needed 864. The dealer recovered by itself. Transactions now leave room for a full list of recent notes.
- In run 2, the ticket took half a minute to notice a dealer that was still starting. `npm run live` now prints its link only when the dealer is ready.

## Varial wallet

`npm run browser:varial` traded on Testnet with the real Varial 5.54.0 extension, formerly Freighter, in Chromium 161. A person created the wallet, and the script answered its approval windows. For this run we attached the script to that browser and changed its expected balance, because the account already held test USD.

| Step | Signed by | Ledger |
| --- | --- | ---: |
| Claim test USD | Varial | [6522713](https://stellar.expert/explorer/testnet/tx/252321571cd251ccfea6c02a7c32ee783d73d19923dc5c5fc078af91ca7d13d8) |
| Shield $1,000 | Varial | [6522714](https://stellar.expert/explorer/testnet/tx/e949817e1910dd62fb92314a544d7473a9ae3a290c34c5c443bd97d6a0a1cb33) |
| Open a trade with the dealer | Fee relay | [6522716](https://stellar.expert/explorer/testnet/tx/f0adedc824f010af6549da2d3ae0517a68fe844db318f0702f88b5ccafff1268) |
| Withdraw the change | Fee relay | [6522717](https://stellar.expert/explorer/testnet/tx/fef0074673381859700b7bdea402e0b0a81e9f4394b45aa2dd568045d0f9d647) |

Declining the connection or a signature left the app usable and explained why. A stand-in that answers the same messages covered a locked wallet, the wrong network and a signature from another account. The app refused all three.

Testing found three problems, now fixed:

- Without the extension, connecting waited forever and blocked the app. It now reports the missing extension in about two seconds, and the offline browser test covers it.
- One failed Testnet read after a successful withdrawal showed "Unable to complete this action". The app now repeats read-only calls, then says that Testnet is not responding.
- An account without test XLM got a raw error. The app now says to fund it.

## Instructions used

| Operation | CPU instructions |
| --- | ---: |
| Open, with two proofs | 85.0–85.3 million |
| Record prices for 25 markets with both oracles | 22.5 million |
| Settle | 77.6 million |
| Withdraw | 39.5 million |

These are the limits that simulation set for the transactions above. They include storage and contract logic.

## Automated checks

- **Contract:** 18 Rust tests with real proofs. We also broke the contract in 13 ways, such as skipping the nullifier check or the oracle comparison, and the tests caught each one.
- **App:** unit tests, 16 real proofs that fail when a signal changes, and 500 payouts that add up exactly.
- **Browser:** two wallets trade with each other and with the dealer against a simulated ledger. Both pages fit 17 widths from 320 to 1,600 pixels, with and without live prices.

## Known gaps

- **The first call reveals which notes paid for it.** The vault held only two notes, and the app then filled the candidate list by repeating the real one. We found this while reading the transaction back. The app now repeats candidates at random, and a test covers it. The put above had four different candidates per side.
- A real two-hour outage remains untested.
- Nobody outside the project has reviewed the contract, the circuits or the key setup.

## Earlier deployment

These trades used [an earlier contract](https://lab.stellar.org/r/testnet/contract/CAALPLRMJWGU6S6FJEHIVCXE67VD7RKMX6DNDNZCKYRMZZ33CX2W7UTM) with the same circuits and keys, before the RedStone check, error codes and events. Its Wasm SHA-256 is `4312a9fbb5e4e79bac94fef0d6e32c4a51c8c97d9bfb58c3c2582900344e06eb`. Public RPC no longer serves some of these transactions, but the explorer links remain.

### 23 December 2026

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

All ten transactions returned `SUCCESS` via Testnet RPC. Each transaction targeted the deployed contract. Each settlement commitment matched its opening and each expiry matched the sampled timestamp. Both distributions totaled 600 test USD. The negative checks used transaction simulations. The early-settlement simulation used a placeholder proof.

### 22 December 2026

The following terms are disclosed for these disposable demos. Each position represented 0.025 BTC, with a 100 test USD premium and a 500 test USD cap. Independent buyer and seller accounts funded both trades. A separate sponsor submitted the two funding proofs atomically. The call was settled by the buyer and the put by the seller to demonstrate independent settlement. Direct submission reveals the fee payer's wallet. The browser uses the relay by default.

| Product | Expiry UTC | Strike | BTC/USD at expiry | Buyer credit | Seller credit | Total |
|---|---|---:|---:|---:|---:|---:|
| Call | 12:20 | 40,000 | 45,369.364691 | 134.234117 | 465.765883 | 600 |
| Put | 12:25 | 52,000 | 45,387.379047 | 165.315523 | 434.684477 | 600 |

**Call** · [Open](https://stellar.expert/explorer/testnet/tx/8529f210fcc955442541d40899b79ad2c91bd7ff6fbee4f68247ed7f0962e46f) · [Oracle batch](https://stellar.expert/explorer/testnet/tx/bd1ae4e837c57c5f7f06094114cbcad6ba6d9552476d4b70b4366b62dc6f8ba6) · [Settle](https://stellar.expert/explorer/testnet/tx/8d1ffe7476510c1ac89e78b0ccb4f6b650dac8712a1b94209b0f34745c3fa9ab) · [Buyer withdrawal](https://stellar.expert/explorer/testnet/tx/b6e3c1169a1991632252e09b4db29e4b659fbfd05b8f8ea4524ee6e4a3354c78) · [Seller withdrawal](https://stellar.expert/explorer/testnet/tx/f83b78021d1d00d55c5d0fafbf90fbedef41a65a1f6722dd39810616b933c928)

**Put** · [Open](https://stellar.expert/explorer/testnet/tx/cea43b72a5f03700c6cec3a6fb9409fed50705f8fae4aac459272bce5b74da00) · [Oracle batch](https://stellar.expert/explorer/testnet/tx/567178e2cc255ccc8c9149a9ae3d16c6971a520a8e59fb76ac61adfd1964ac62) · [Settle](https://stellar.expert/explorer/testnet/tx/a94c788cacd19ef677f1f00d2170fd6b0468a2f1369309c6e16fb5b4290f8d2f) · [Buyer withdrawal](https://stellar.expert/explorer/testnet/tx/1654c7c6c7566f8b90204398e7c40c6f80430b595c0dd58bc5dbdf25e989f84d) · [Seller withdrawal](https://stellar.expert/explorer/testnet/tx/82b33c873ee2fadea3a88e4df06d26ef82463774c79490ada1315aecfb7cb5d1)
