# Option

**An options venue on Stellar where the terms of each trade stay private.** Buy or sell a call or put on crypto, forex or gold. Dealers compete with firm prices in seconds, both sides lock USDC in a Soroban contract, and the contract pays out at expiry. You can also leave early. The public ledger never shows the asset, direction, strike, size, premium or payout.

On a public venue, anyone can read a hedge and trade against it. Option uses zero-knowledge proofs so that the contract can check a trade without learning it.

[Run it](#run-it) · [Make a trade](#make-a-trade) · [Verify it on Testnet](#verify-it-on-testnet) · [How it works](#how-it-works) · [Limits](#limits)

![A settled Testnet trade on the home page, with its private terms beside the public transaction](docs/ledger-view.png)

## Run it

You need **Node.js 24**, or 22.12 or later in the 22.x series, and a network connection. The contract is already deployed and the proving keys are included, so you don't need Rust, the Stellar CLI, a wallet or any environment variables.

```sh
git clone https://github.com/dun999/option.git
cd option
npm ci
npm run live
```

`npm run live` creates disposable Testnet accounts, buys Testnet USDC for the dealers, builds the app and starts the website, the price keeper and two dealers. When everything is ready it prints **Open http://127.0.0.1:3147/market#trade**. Press `Ctrl+C` to stop everything.

To look around without creating accounts, run `npm run preview` instead. The dealers then show as offline.

## Make a trade

1. Open [the ticket](http://127.0.0.1:3147/market#trade). It starts with a five-minute BTC call at the current price. Select **Get firm quotes**.
2. Enter a passphrase of 10 or more characters and choose **Create local wallet**. The app gets free Testnet XLM, exchanges it for USDC on Stellar and deposits $1,000 in your private balance.
3. Select **Get firm quotes** again. Both dealers price the trade and prove their collateral. Pick a price. It is firm for two minutes.
4. Select **Accept and pay**. Your browser proves that you can pay, and one transaction opens both sides.
5. In **Portfolio**, select **What the chain sees**. The app fetches the transaction from Testnet and shows your terms beside the public record.
6. Select **Leave early** to see what the dealers pay for your position right now, or wait for expiry. A dealer settles about a minute later and the page updates by itself.
7. In **Vault**, withdraw any amount to any Stellar account that holds USDC.

Choose **Sell** on the ticket to take the other side and earn the premium. To trade with a person instead, choose **Someone I know** and follow [the two-wallet walkthrough](docs/guide.md#trade-with-someone-you-know).

## Verify it on Testnet

**Contract** · [`CDMYZ2QWYQCVHSJW5Z6XFFRCD4UA3YVKCDB2QMX5LXQIWWE6WNFKWDRZ`](https://lab.stellar.org/r/testnet/contract/CDMYZ2QWYQCVHSJW5Z6XFFRCD4UA3YVKCDB2QMX5LXQIWWE6WNFKWDRZ) on Stellar Testnet ([deployment](https://stellar.expert/explorer/testnet/tx/9830ae464b8ae12e73a49f3f22ea3508fa582ae1bfb4a0bdda1ccdf6830e8345))

We disclosed the terms of these throwaway trades from 31 December 2026 so that you can check the results by hand. Each has a $20 premium and a $100 payout cap, paid in Testnet USDC.

| BTC | Strike | Size | Price at expiry | Open | Prices | Settle | Buyer withdrew | Seller withdrew |
| --- | ---: | ---: | ---: | --- | --- | --- | ---: | ---: |
| Put | $51,200 | 0.195313 | $51,120.415412 | [6534286](https://stellar.expert/explorer/testnet/tx/6c329332002f99a7893d1519514a754d7cecd9de124134750b11fe19329df30e) | [6534337](https://stellar.expert/explorer/testnet/tx/98224dbf1535784a501ba2a812d3199e3242f479f85936b4f56c85462690e1b9) | [6534338](https://stellar.expert/explorer/testnet/tx/03670999e7d5d3baa29c8467c696b95397e3dd1235aabef75aa97fa3ab7ca77d) | [15.543904](https://stellar.expert/explorer/testnet/tx/72dbfba0062cf00c311b960a0028563ebadc93b88b56ea22135415275cb50a47) | [104.456096](https://stellar.expert/explorer/testnet/tx/2cd25c76bd5c7e7168df53f66f9a4b85b22f13482d0be72668e3d920e31beda2) |
| Call | $51,210 | 0.195274 | $51,216.496601 | [6534344](https://stellar.expert/explorer/testnet/tx/edb54550825e7eb3126a50382918a7ab85659f74c69a2d06d01fce4242d8e4b8) | [6534397](https://stellar.expert/explorer/testnet/tx/e7f59b1fd4ea5f67aa4f3d09e515cfbb584f5ccfe7a906f2b03373b9a6885aa6) | [6534398](https://stellar.expert/explorer/testnet/tx/666f7194003d708d27203afff0d4debc3932cf453f56cf447b71bc15c85a45f3) | [1.268617](https://stellar.expert/explorer/testnet/tx/e149cb3071c95e8cc15e8f1de50a82608e0698e79536c919b92eebaf05647727) | [118.731383](https://stellar.expert/explorer/testnet/tx/8914ae22f5d4c643e480d0afa7770c52ec40d6d519f85d426191682f84b4ae49) |
| Call, position sold | $51,140 | 0.195542 | $51,161.972222 | [6534230](https://stellar.expert/explorer/testnet/tx/616e354bf61f30f1dcb7e06ecd0382f4efa1b604c92f1dcb26b46f9bce077af0), sold [6534231](https://stellar.expert/explorer/testnet/tx/f71d283e6c73b3a0e2fa17900a5a940aeb08eb2c39ef03c00d56ce718b464dce) | [6534277](https://stellar.expert/explorer/testnet/tx/56c5686985ec25cae6290ab325f3366ead08d6e8665066302f239f193279aa29) | [6534278](https://stellar.expert/explorer/testnet/tx/5143ab3376540b500121cbafaad7f6b464b73364ad1b3463ebcb88981b0665fc) | [4.296492](https://stellar.expert/explorer/testnet/tx/379cf32fe57c0112e461c8c33372107c84d0efea6c5a6bf67e63ef37e964b236) | [115.703508](https://stellar.expert/explorer/testnet/tx/55cd1f57eaf861421cb029a9f4f2c0cefc9d6f86528a1a51fb540aaf5424b8bf) |
| Call, closed early | $51,160 | 0.195465 | Not used | [6534221](https://stellar.expert/explorer/testnet/tx/894dd3af1d0ca0d079a110a671dba044cf2a39e362921a01e8b12e416a8816af) | None | [6534222](https://stellar.expert/explorer/testnet/tx/8e9e92d02481422a9a04b5054a20f3d931cfd7b5317a43429e848149c1d09ed2) | [35](https://stellar.expert/explorer/testnet/tx/f2a36b78770103f243f4f58829d83b2998be24416409d2546891c599c9381527) | [85](https://stellar.expert/explorer/testnet/tx/4ca18524f38ab266a865bcb723c17faa81d3fac0f9433e28b03a4f19eb38377a) |

The put pays `(51,200 − 51,120.415412) × 0.195313`, rounded down to six decimals: **15.543904**. The seller receives the rest of the $120 that both sides locked. In the third trade, the buyer sold the position to somebody else before expiry, and the new holder got the payout. Links under **Open**, **Prices** and **Settle** show ledger numbers.

Read any of these transactions from your terminal, without a wallet:

```sh
npm run inspect -- 6c329332002f99a7893d1519514a754d7cecd9de124134750b11fe19329df30e 03670999e7d5d3baa29c8467c696b95397e3dd1235aabef75aa97fa3ab7ca77d
```

To make your own, run `npm run accounts` and `npm run demo -- put`. It opens, settles and withdraws in 3 to 9 minutes. `npm run demo -- close` leaves a trade early in under a minute. On the way they try a forged proof, a replay, an early settlement, a second settlement, a redirected withdrawal and a second withdrawal, and check that the contract refuses each one for the right reason.

[Full results and measurements](VERIFICATION.md) · [Rebuild the contract from source](docs/guide.md#reproduce-the-contract-build) · [Check the proving keys](docs/guide.md#check-the-proving-keys)

## Who it's for

A miner has to sell BTC next month to pay for electricity and wants protection against a fall. A put provides it, but on a public venue the order shows everyone the miner's price and size. Traders already avoid this: [research on equity options](https://doi.org/10.1017/S0022109000002234) found that informed traders split orders to hide among others, and [a study of Deribit](https://arxiv.org/abs/2109.02776) found that groups of Bitcoin option trades reveal expectations about price. On-chain venues such as [Opyn](https://github.com/opynfinance/GammaProtocol/blob/master/contracts/core/Otoken.sol#L20-L36) record the strike and option type in public.

Option gives that miner competing private quotes for terms of up to a month, a counterparty whose money is already locked, a way out before expiry, and no margin calls.

| | The two traders | Everyone else |
| --- | --- | --- |
| Asset, direction, strike, size, premium, cap | Yes | No |
| Payout | Yes | Only as a commitment |
| Which deposit paid for the trade | Only their own | No. It could be any note in the vault |
| Expiry, deadline, and when a trade opens or ends | Yes | Yes |
| Deposits and withdrawals between a wallet and the vault | Yes | Yes, with amounts |

## How it works

```mermaid
sequenceDiagram
    participant B as Buyer's browser
    participant D as Dealers
    participant C as Soroban contract
    participant O as Reflector and RedStone
    B->>D: Encrypted request
    D->>B: Encrypted offers, each with a proof of collateral
    B->>C: Both funding proofs in one transaction
    Note over C: Checks the proofs, stores one commitment
    opt Leave early
        B->>D: What do you pay for this position?
        D->>B: Firm price with a proof
        B->>C: Both proofs end or transfer the trade
    end
    C->>O: Prices of all 25 markets at expiry
    D->>C: Proof of the payout for the committed terms
    Note over C: Issues two private payout notes
```

- **Real money in and out.** [The vault](contracts/src/vault.rs) holds USDC and stores commitments called notes. A withdrawal pays any amount to any account, and its proof names the recipient, so nobody can redirect it.
- **Hidden among everyone.** Every note is a leaf of [one Merkle tree](contracts/src/tree.rs). A proof shows that you own some note in it without saying which one.
- **Full collateral.** The buyer locks the premium and the seller locks the largest possible payout in the same transaction. Nobody can be liquidated or fail to pay.
- **A way out.** Your counterparty can buy you out, or anyone can take over your position. The other side doesn't have to agree, because its money is already locked.
- **Dealers that compete.** [Each dealer](src/dealer) prices with Black–Scholes on measured volatility, charges more as its own risk grows, and runs the same code as your browser. Dealers have no special rights in the contract, and [anyone can run one](docs/guide.md#run-your-own-dealer).
- **Settlement that hides the market.** The contract records the prices of all 25 markets, and the proof shows that the payout is right for one of them.
- **No owner.** The contract has no administrator, no pause and no upgrade.

### Oracle safety

A wrong price is the main danger for an options venue, so [the oracle rules](contracts/src/oracle.rs) are strict:

- A trade settles only at Reflector's price for the **exact** expiry. A neighbouring interval never counts.
- For **BTC, ETH and XLM**, the RedStone price closest to expiry must agree within 5%. RedStone can block a price but never set one.
- If the two disagree, the contract holds the price back. If they still disagree after two hours, **both sides get their money back**. The same happens when a price never arrives.
- A recorded price is final, and anyone can trigger the recording, so neither trader can block a price they dislike. If nobody records it before Reflector drops it from its history, both sides are refunded.
- The contract publishes how many sources confirmed each price in a `price_recorded` event.

RedStone updates about once an hour on Testnet. When it has no price within two hours of expiry, and for the other 22 markets, Reflector decides alone.

## Tests

| Command | What it checks | Needs |
| --- | --- | --- |
| `npm run check` | Formatting, types, unit tests, 22 real proofs with altered signals and the production build | Nothing else |
| `cd contracts && cargo test` | The contract with real proofs: the full lifecycle, early exits, replays, forged and aliased signals, refunds and oracle disputes | [rustup](https://rustup.rs) |
| `npm run browser:offline` | Two browser wallets trade with each other and with both dealers, leave early and withdraw, against a simulated ledger | A running preview and `npx playwright install chromium` |
| `npm run demo -- call` | A full trade on Testnet, with attacks. Also `put`, `close`, `sale` and `refund` | `npm run accounts` |
| `npm run ceremony verify` | That the proving keys follow from the circuits, step by step | Network access |
| `npm run browser:varial` | A Testnet trade signed by the real Varial wallet, formerly Freighter | `npm run live` and [a new wallet](docs/guide.md#test-with-the-varial-wallet) |

[The workflow](.github/workflows/check.yml) runs the first three on every push. Contributors and coding agents can start with [AGENTS.md](AGENTS.md) and the [code map](docs/guide.md#code-map).

## Limits

| Part | Current state |
| --- | --- |
| Network | Stellar Testnet, where USDC has no value. Moving to Mainnet needs an audit, outside key contributors and real USDC. |
| Audit | None. |
| Proving keys | Public powers of tau, one contribution by the maintainer and a public beacon. Until outsiders contribute, you have to trust that the maintainer kept nothing. [Check every step](docs/guide.md#check-the-proving-keys). |
| Privacy | Your counterparty knows the terms, and so do the dealers you ask. After a sale, the former holder still knows them. Few people use the vault today, so matching amounts and times can link a wallet to a trade. The fee relay and the RPC server see network addresses. |
| Dealers | This site runs both dealers itself. Their loss limits are fixed and they don't hedge elsewhere. |
| Loading | A wallet downloads every note to find its own. The first load takes about 10 seconds per 100,000 notes. |
| Not seen on Testnet | A disagreement between the two oracles. Rust tests cover it with mock oracles and real proofs. |

## Troubleshooting

| Problem | What to do |
| --- | --- |
| Friendbot times out | Run the command again. It reuses the saved accounts. |
| "Varial not found" | Install or enable the extension and reload, or choose **Create local wallet**. |
| The dealers are offline | Start the app with `npm run live`, not `npm run preview`. |
| Live prices unavailable | The app retries every minute. Trading stays off until Reflector has a recent price. |
| The browser can't find your vault | Use the same browser profile and address. `localhost` and `127.0.0.1` have separate storage. |
| A port is in use | Stop the other program, or run `PORT=3200 npm run live`. The dealers' ports, 3148 and 3149, are in `dealers.json`. |

## License

[GPL-3.0](LICENSE), which matches the proof libraries it builds on. [Asset credits](public/market-icons.txt)
