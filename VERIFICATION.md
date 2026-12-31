# Testnet verification

31 December 2026 · Stellar Testnet

| | |
| --- | --- |
| Contract | [`CDMYZ2QWYQCVHSJW5Z6XFFRCD4UA3YVKCDB2QMX5LXQIWWE6WNFKWDRZ`](https://lab.stellar.org/r/testnet/contract/CDMYZ2QWYQCVHSJW5Z6XFFRCD4UA3YVKCDB2QMX5LXQIWWE6WNFKWDRZ) |
| Deployment | [Transaction](https://stellar.expert/explorer/testnet/tx/9830ae464b8ae12e73a49f3f22ea3508fa582ae1bfb4a0bdda1ccdf6830e8345) |
| Wasm SHA-256 | `59cc655f79b2b43978433feb08c7f306eb6be2652d246662670dcbae8a99e110` |
| Money | [Circle's Testnet USDC](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |

We downloaded the deployed Wasm and it was identical to `contracts/option.wasm`, which we built from source. `sha256sum -c SHA256SUMS` checks the shipped files. [Rebuild it yourself](docs/guide.md#reproduce-the-contract-build).

`npm run ceremony verify` confirmed that all five proving keys follow from the circuits, the public powers of tau, one contribution and drand round 6775446, and that the contract holds the same keys.

## Recorded trades

`npm run demo` traded with separate buyer, seller and fee accounts and real Testnet USDC. Each trade is $10,000 of exposure for a $20 premium with a $100 cap. We disclose the terms so that you can check them. Links show ledger numbers.

| BTC | Strike | Size | Price at expiry | Open | Prices | Settle | Buyer withdrew | Seller withdrew |
| --- | ---: | ---: | ---: | --- | --- | --- | ---: | ---: |
| Put | $51,200 | 0.195313 | $51,120.415412 | [6534286](https://stellar.expert/explorer/testnet/tx/6c329332002f99a7893d1519514a754d7cecd9de124134750b11fe19329df30e) | [6534337](https://stellar.expert/explorer/testnet/tx/98224dbf1535784a501ba2a812d3199e3242f479f85936b4f56c85462690e1b9) | [6534338](https://stellar.expert/explorer/testnet/tx/03670999e7d5d3baa29c8467c696b95397e3dd1235aabef75aa97fa3ab7ca77d) | [15.543904](https://stellar.expert/explorer/testnet/tx/72dbfba0062cf00c311b960a0028563ebadc93b88b56ea22135415275cb50a47) | [104.456096](https://stellar.expert/explorer/testnet/tx/2cd25c76bd5c7e7168df53f66f9a4b85b22f13482d0be72668e3d920e31beda2) |
| Call | $51,210 | 0.195274 | $51,216.496601 | [6534344](https://stellar.expert/explorer/testnet/tx/edb54550825e7eb3126a50382918a7ab85659f74c69a2d06d01fce4242d8e4b8) | [6534397](https://stellar.expert/explorer/testnet/tx/e7f59b1fd4ea5f67aa4f3d09e515cfbb584f5ccfe7a906f2b03373b9a6885aa6) | [6534398](https://stellar.expert/explorer/testnet/tx/666f7194003d708d27203afff0d4debc3932cf453f56cf447b71bc15c85a45f3) | [1.268617](https://stellar.expert/explorer/testnet/tx/e149cb3071c95e8cc15e8f1de50a82608e0698e79536c919b92eebaf05647727) | [118.731383](https://stellar.expert/explorer/testnet/tx/8914ae22f5d4c643e480d0afa7770c52ec40d6d519f85d426191682f84b4ae49) |
| Call, position sold | $51,140 | 0.195542 | $51,161.972222 | [6534230](https://stellar.expert/explorer/testnet/tx/616e354bf61f30f1dcb7e06ecd0382f4efa1b604c92f1dcb26b46f9bce077af0), sold [6534231](https://stellar.expert/explorer/testnet/tx/f71d283e6c73b3a0e2fa17900a5a940aeb08eb2c39ef03c00d56ce718b464dce) | [6534277](https://stellar.expert/explorer/testnet/tx/56c5686985ec25cae6290ab325f3366ead08d6e8665066302f239f193279aa29) | [6534278](https://stellar.expert/explorer/testnet/tx/5143ab3376540b500121cbafaad7f6b464b73364ad1b3463ebcb88981b0665fc) | [4.296492](https://stellar.expert/explorer/testnet/tx/379cf32fe57c0112e461c8c33372107c84d0efea6c5a6bf67e63ef37e964b236) | [115.703508](https://stellar.expert/explorer/testnet/tx/55cd1f57eaf861421cb029a9f4f2c0cefc9d6f86528a1a51fb540aaf5424b8bf) |
| Call, closed early | $51,160 | 0.195465 | Not used | [6534221](https://stellar.expert/explorer/testnet/tx/894dd3af1d0ca0d079a110a671dba044cf2a39e362921a01e8b12e416a8816af) | Not needed | [6534222](https://stellar.expert/explorer/testnet/tx/8e9e92d02481422a9a04b5054a20f3d931cfd7b5317a43429e848149c1d09ed2) | [35](https://stellar.expert/explorer/testnet/tx/f2a36b78770103f243f4f58829d83b2998be24416409d2546891c599c9381527) | [85](https://stellar.expert/explorer/testnet/tx/4ca18524f38ab266a865bcb723c17faa81d3fac0f9433e28b03a4f19eb38377a) |

In each trade the two payouts add up to exactly the $120 that both sides locked.

- **Early close.** The buyer and the seller agreed that the buyer leaves with $35. No oracle price was involved.
- **Position sale.** The buyer sold the position to a third trader for $25. The seller did not take part, and the trade settled at expiry for the new holder.

Before and after each step, the demo simulated an attack and checked the contract's error code:

| Attack | Contract error |
| --- | --- |
| Change a public value in a valid proof | `InvalidProof` |
| Open the same trade twice | `TradeExists` |
| Settle before expiry | `NotExpired` |
| Settle, close or sell the same trade twice | `TradeNotOpen` |
| Send a withdrawal to somebody else | `WrongRecipient` |
| Withdraw the same note twice | `NoteSpent` |
| Force a refund while a price can still arrive | `InvalidProof` |

The contract refused every one. These were simulations against the deployed contract, so they left no transactions.

## Refund after a missing price

Reflector lists MATIC on Testnet but never has a price for it, so `npm run demo -- refund` can test a real missing price. The trade is a call on 174,125.021766 MATIC with a $0.05743 strike, a $20 premium and a $100 cap. It expired at 05:25 UTC on 31 December 2026.

| Step | Ledger | Result |
| --- | ---: | --- |
| Open | [6534176](https://stellar.expert/explorer/testnet/tx/5b51790355f7d868f8a9ba6bf01fc08aa4fde9c0a6ef6c050fee0ede5c639c4f) | $120 locked |
| Record prices after expiry | [6534218](https://stellar.expert/explorer/testnet/tx/5f07b34a3031d66afbb739ee7c9b6c37e3780f00eacbedee2caef1dfa82efa26) | Nothing recorded for MATIC. The contract refused a refund |
| Record prices after the two-hour window | [6535655](https://stellar.expert/explorer/testnet/tx/7dc261c625fe90acd5318cc11c1b174b8a33450d14cf3515ef7939e83a9bab0f) | Still no price for MATIC |
| Settle | [6535656](https://stellar.expert/explorer/testnet/tx/228e3e675f8673db77b6a20148c14682baf6769e2d1286e4980c0c05f3035b19) | Refunded. The contract refused a second settlement |
| Buyer withdrew | [6535658](https://stellar.expert/explorer/testnet/tx/b96f4764f34a096464c97b65a7b2ec5e810137de8bcf3b397b894cd0d65ed5d5) | $20, the premium |
| Seller withdrew | [6535660](https://stellar.expert/explorer/testnet/tx/6c6bd4550d2d4885906218000ca212e5fdca3bc6aeb3d10a01eca46ae96faa63) | $100, the locked cap |

The window closed at 07:25 UTC. Each side got back exactly what it had locked, $120 in total.

## Trades in the browser

Both checks ran in headless Chromium against `npm run live`, with real dealers and Testnet USDC.

**Every feature** (`npm run browser`, 82 seconds): two people created wallets, restored a backup and traded with each other. One of them then bought an option from a dealer, sold one to a dealer, left that position early and withdrew $50 of a larger balance.

**The README's trade**, from an empty browser to the money back in the account:

| Step | Time |
| --- | ---: |
| Create a wallet, exchange XLM for USDC and deposit $1,000 | 14 s |
| Get two firm quotes: $13.13 and $13.82 | 6 s |
| Accept and [open](https://stellar.expert/explorer/testnet/tx/e4b42b28bf3b76e3ab01694824d9d8789e35df0ec7297ea3a923a254e51519fe) | 11 s |
| Read the transaction back and compare it with the terms | 1 s |
| Dealer [settles](https://stellar.expert/explorer/testnet/tx/b1ca11d0f28c2eeb5949e5219f2ee3a38b2e6dcaeabd97cd375f265f75538917) by itself, and the page updates | 57 s after expiry |
| Withdraw the whole balance | 8 s |

This five-minute BTC call finished below its $51,207.73 strike, so the buyer lost the premium. It ran against the container below. A second run against `npm run live` took 23, 4 and 5 seconds for the first three steps. A third, from a fresh clone with no settings, took 16, 4 and 6 seconds to [open](https://stellar.expert/explorer/testnet/tx/8889e2114fe9f42c831c45951f87d1241fedb73aceb49846db245a206a229087). It settled 71 seconds after expiry and withdrew the whole balance.

The browser reported no errors.

## Container

We built the [Dockerfile](Dockerfile) and started it with an empty volume. It created its accounts, bought USDC and reported healthy after 18 seconds. It runs without root privileges and used about 550 MB of memory. After a restart it was healthy in 6 seconds with the same keys, and both dealers were ready to quote.

## Storage upkeep

Stellar archives storage that nobody extends. We ran the keeper's check with a higher threshold, and it extended the contract, its code, the tree and the note lists. A second check found nothing left to do.

## Cost of each step

| Step | CPU instructions | Network fee |
| --- | ---: | ---: |
| [Deposit](https://stellar.expert/explorer/testnet/tx/33cedf8f7e678265ad9c242a4fec62b3522ecd75cbe340f8f98347d1fc640ae8) | 31 million | 0.02 XLM |
| Open, with two proofs | 88 million | 0.16 XLM |
| Close early | 85 million | 0.02 XLM |
| Sell a position | 87 million | 0.13 XLM |
| Record prices for 25 markets | 26 million | 0.48 XLM |
| Settle | 67 million | 0.02 XLM |
| Withdraw | 58 million | 0.08 XLM |

Stellar allows 400 million instructions per transaction. The other rows come from transactions above. Fees depend mostly on storage rent. Recording prices cost 0.005 XLM instead of 0.48 in the put trade, and the first opening after the deployment paid 61.57 XLM, almost all of it rent that keeps the contract from being archived. A funding proof takes about 1.2 seconds in desktop Chromium on an Apple silicon Mac.

## Automated checks

- **Contract:** 23 Rust tests with real proofs. Only the oracles are mocks.
- **App:** 61 unit tests, then 22 real proofs in full trades, each of which fails when a signal changes.
- **Browser:** the trades above against a simulated ledger with real dealers and proofs, a layout check at 17 widths from 320 to 1,600 pixels with and without prices, and an animation check.

## Known gaps

- The two oracles have never disagreed on Testnet, so a held price is only tested with mock oracles.
- Nobody outside the project has reviewed the contract or the circuits, or contributed to the proving keys.
- The real Varial wallet (formerly Freighter) was last tested on 30 December 2026 with the previous version. That run covered connecting, declining and signing. The deposits it signs have changed since, and the test needs a person: `npm run browser:varial`.
- The other five wallets have no recorded test with a real signature. From the app, the real Albedo and xBull windows opened and cancelling worked. Rabet, Hana and Scopuly were only checked with simulated extensions or with none installed.
- BTC, ETH and XLM have a second price source. The other 22 markets rely on Reflector alone.

## Earlier versions

Until 30 December 2026, Option used credits issued by the contract instead of USDC, one dealer, and proofs that hid a note among four. [Its results](https://github.com/dun999/option/blob/c0cdf51/VERIFICATION.md) are in the git history.
