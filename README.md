# Option

**An options venue on Stellar where the terms of each trade stay private.** Buy a call or put on crypto, forex or gold. A dealer quotes a firm price in seconds, both sides lock their money in a Soroban contract, and the contract pays out at expiry. The public ledger never shows the asset, direction, strike, size, premium or payout.

On a public venue, anyone can read a hedge and trade against it. Option uses zero-knowledge proofs so that the contract can check a trade without learning it.

[Run it](#run-it) · [Make a trade](#make-a-trade) · [Verify it on Testnet](#verify-it-on-testnet) · [How it works](#how-it-works) · [What is unfinished](#what-is-unfinished)

![A settled Testnet trade on the home page, with its private terms beside the public transaction](docs/ledger-view.png)

## Run it

You need **Node.js 24**, or 22.12 or later in the 22.x series, and a network connection. The contract is already deployed and the proving keys are included, so you don't need Rust, the Stellar CLI, a wallet or any environment variables.

```sh
git clone https://github.com/dun999/option.git
cd option
npm ci
npm run live
```

`npm run live` creates disposable Testnet accounts, builds the app and starts three processes: the website with its fee relay, the price keeper and the dealer. Within about 30 seconds it prints **Open http://127.0.0.1:3147/market#trade**. Press `Ctrl+C` to stop everything.

To look around without creating accounts, run `npm run preview` instead. The dealer then shows as offline.

## Make a trade

One person can finish a whole trade in **6 to 11 minutes**. Most of that is waiting for a five-minute option to expire.

1. Open [the ticket](http://127.0.0.1:3147/market#trade). It starts with a five-minute BTC call at the current price. Select **Get a firm quote**.
2. Enter a passphrase of 10 or more characters and choose **Create local Testnet wallet**. The app gets test XLM, claims test USD and shields $1,000. This took 14 to 18 seconds in our runs.
3. Select **Get a firm quote** again. The dealer prices the trade and proves its collateral in 3 to 5 seconds. Its price is firm for two minutes.
4. Select **Accept and pay**. Your browser proves that you can pay the premium, and one transaction opens both sides.
5. In **Portfolio**, select **What the chain sees**. The app fetches the transaction from Testnet and shows your terms beside the public record.
6. Wait for expiry. The dealer settles about a minute later and the page updates by itself. You can also select **Settle privately** and do it yourself.
7. In **Vault**, withdraw your payout to your public balance.

To trade with a person instead, choose **Someone I know** and follow the [two-wallet walkthrough](docs/guide.md#two-wallet-walkthrough).

## Verify it on Testnet

**Contract** · [`CAFYURSAWGORJF4EKVSTL7ZB3P7VK4JS7O5OQ7EWS7KZSUKFE7ZL4UKX`](https://lab.stellar.org/r/testnet/contract/CAFYURSAWGORJF4EKVSTL7ZB3P7VK4JS7O5OQ7EWS7KZSUKFE7ZL4UKX) on Stellar Testnet ([deployment](https://stellar.expert/explorer/testnet/tx/723a10f33fc415042b92f28c71a54a71378405d48dc15765e00e82f86cecd18e))

We disclosed the terms of these throwaway trades from 30 December 2026 so that you can check the results by hand. Each covers 0.025 BTC for a $100 premium and a $500 payout cap.

| BTC | Strike | Price at expiry | Open | Prices | Settle | Buyer withdrew | Seller withdrew |
| --- | ---: | ---: | --- | --- | --- | ---: | ---: |
| Put | $52,000 | $48,625.748725 | [6517966](https://stellar.expert/explorer/testnet/tx/1312ca0ff94bf956f444014eef12bb87062f1c2db5e9ee5b2e11b68491281ec9) | [6518030](https://stellar.expert/explorer/testnet/tx/8c06d4a6fb132df628e3eee9cf2ddf9ea6bde81bfec2bc7e2460ae470be829ca) | [6518033](https://stellar.expert/explorer/testnet/tx/ecf468cbc0390cc738bc52e456fc3775df6f8de763512c264c74ad18c662ee73) | [84.356281](https://stellar.expert/explorer/testnet/tx/81470aff45a45689f44d6af7ea52a69eca107ab4c138524d7249f62109c84a25) | [515.643719](https://stellar.expert/explorer/testnet/tx/67a0aceb0cf43566f5da1ab5dc6c3d39725b97b578fe0a16eeca1df4fa89d77b) |
| Call | $40,000 | $48,605.510964 | [6517924](https://stellar.expert/explorer/testnet/tx/6d9dc3a609ea719befbe8f1fb60fac613f9c7ea9388321c275813f6b805a1182) | [6517958](https://stellar.expert/explorer/testnet/tx/e382809a34bd4ee4b5ea97eafe6bcbe7e518b884c3921b3da1ea615828ffc3d8) | [6517961](https://stellar.expert/explorer/testnet/tx/64157c49c526bdf59c41f891512d0184210157a13fc3ab0f842a3a5e425faa9c) | [215.137774](https://stellar.expert/explorer/testnet/tx/4de204092abcd93069a241807bc124d6ab4040f28df992f3428d30a84c3e3e65) | [384.862226](https://stellar.expert/explorer/testnet/tx/829c7dc123eaac42b3ebe76dc6d0f1916c113b5e3e7a0709bf08aaa4482ab550) |

The put pays `(52,000 − 48,625.748725) × 0.025`, rounded down to six decimals: **84.356281**. The seller receives the rest of the $600 that both sides locked. Links under **Open**, **Prices** and **Settle** show ledger numbers.

Read any opening or settlement from your terminal, without a wallet:

```sh
npm run inspect -- 1312ca0ff94bf956f444014eef12bb87062f1c2db5e9ee5b2e11b68491281ec9 ecf468cbc0390cc738bc52e456fc3775df6f8de763512c264c74ad18c662ee73
```

Testnet's public RPC keeps about a week of history. To record a fresh trade with your own transactions, run `npm run accounts` and `npm run demo -- put`. It opens, settles and withdraws in 3 to 9 minutes. On the way it tries a forged proof, a replay, an early settlement, a second settlement, a redirected withdrawal and a second withdrawal, and checks that the contract refuses each one for the right reason.

[Full results and measurements](VERIFICATION.md) · [Rebuild the contract from source](docs/guide.md#reproduce-the-contract-build)

## Who it's for

A miner has to sell BTC next month to pay for electricity and wants protection against a fall. A put provides it, but on a public venue the order shows everyone the miner's price and size. Traders already avoid this: [research on equity options](https://doi.org/10.1017/S0022109000002234) found that informed traders split orders to hide among others, and [a study of Deribit](https://arxiv.org/abs/2109.02776) found that groups of Bitcoin option trades reveal expectations about price. On-chain venues such as [Opyn](https://github.com/opynfinance/GammaProtocol/blob/master/contracts/core/Otoken.sol#L20-L36) record the strike and option type in public.

Option gives that miner a private quote, a counterparty whose money is already locked, and no margin calls.

| | The two traders | Everyone else |
| --- | --- | --- |
| Asset, direction, strike, size, premium, cap | Yes | No |
| Payout | Yes | Only as a commitment |
| Expiry, deadline, time and fee payer | Yes | Yes |
| Deposits and withdrawals between a wallet and the vault | Yes | Yes, with amounts |

## How it works

```mermaid
sequenceDiagram
    participant B as Buyer's browser
    participant D as Dealer
    participant C as Soroban contract
    participant O as Reflector and RedStone
    B->>D: Encrypted request
    D->>B: Encrypted offer with a proof of collateral
    B->>C: Both funding proofs in one transaction
    Note over C: Checks the proofs, stores one commitment
    Note over B,O: Five minutes to seven days
    C->>O: Prices of all 25 markets at expiry
    D->>C: Proof of the payout for the committed terms
    Note over C: Issues two private payout notes
```

- **Private balances.** [The vault](contracts/src/vault.rs) stores commitments called notes. A proof shows that you own one of up to four candidate notes without saying which.
- **Full collateral.** The buyer locks the premium and the seller locks the largest possible payout in the same transaction. Nobody can be liquidated or fail to pay.
- **Proofs verified on Stellar.** [The contract](contracts/src/verifier.rs) checks Groth16 proofs with Soroban's BN254 host functions. Opening a trade verifies two and uses about 85 million instructions.
- **A dealer that runs the same code as you.** [The dealer](src/dealer) prices with Black–Scholes on recent volatility, adds a margin, and refuses trades outside its limits. It holds no special rights in the contract, and anyone can run one.
- **Settlement that hides the market.** The contract records the prices of all 25 markets, and the proof shows that the payout is right for one of them.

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
| `npm run check` | Formatting, types, unit tests, 16 real proofs with altered signals, 500 payouts and the production build | Nothing else |
| `cd contracts && cargo test` | The contract with real proofs: the full lifecycle, replays, forged and aliased signals, refunds and oracle disputes | [rustup](https://rustup.rs) |
| `npm run browser:offline` | Two browser wallets trade with each other and with the dealer against a simulated ledger | A running preview and `npx playwright install chromium` |
| `npm run demo -- call` | A full trade on Testnet, with attacks | `npm run accounts` |
| `npm run browser:varial` | A Testnet trade signed by the real Varial wallet, formerly Freighter | `npm run live` and [a new wallet](docs/guide.md#test-with-the-varial-wallet) |

[The workflow](.github/workflows/check.yml) runs the first three on every push. Contributors and coding agents can start with [AGENTS.md](AGENTS.md) and the [code map](docs/guide.md#code-map).

## What is unfinished

| Part | Current state |
| --- | --- |
| Money | Testnet only. Test USD is a credit issued by the contract and has no value. |
| Audit | None. The proving keys come from a single-machine development setup, so whoever ran it could forge proofs. A real deployment needs a public ceremony. |
| Privacy | The dealer knows the terms of its own trades, as any counterparty would. Few people use the vault today, so timing and amounts can link a wallet to a trade. The fee relay and RPC see network addresses. |
| Dealer | One dealer with fixed limits: payouts up to $1,000 and seven days. It doesn't hedge its risk. |
| Trading out | A position can't be sold or closed before expiry. |
| Simulated parts | The landing page's payoff slider uses made-up prices. `npm run browser:offline` simulates the ledger. Charts show [saved prices](src/history.json) when the live feed is down, and trading stops until it recovers. |
| Not tested | A real two-hour oracle outage on Testnet. Rust tests cover the refund with mock oracles and real proofs. |

## Troubleshooting

| Problem | What to do |
| --- | --- |
| Friendbot times out | Run the command again. It reuses the saved accounts. In a browser wallet, choose **Fund XLM** in Vault. |
| "Varial not found" | Install or enable the extension and reload, or choose **Create local Testnet wallet**. |
| "Dealer offline" on the ticket | Start the app with `npm run live`, not `npm run preview`. |
| "The dealer is adding collateral" | Wait a minute. The dealer makes several deposits when it first starts. |
| Live prices unavailable | The app retries every minute. Trading stays off until Reflector has a recent price. |
| The browser can't find your vault | Use the same browser profile and address. `localhost` and `127.0.0.1` have separate storage. |
| Port 3147 is in use | Stop the other process, or run `PORT=3200 npm run live`. |

## License

[GPL-3.0](LICENSE), which matches the proof libraries it builds on. [Asset credits](public/market-icons.txt)
