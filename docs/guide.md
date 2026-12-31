# Trading and development guide

[Quick start](../README.md#how-to-run) · [Testnet transactions](../VERIFICATION.md)

Run all commands from the repository root. Use Stellar Testnet accounts only. USDC on Testnet is issued by Circle and has no value.

## Website

- `/` lists the markets with live prices, a payoff simulator that uses the current price and volatility, and a real settled trade next to its public record. **Launch app** opens `/market`.
- `/market` has five tabs: Markets, Trade, Private Quotes, Portfolio and Vault.
- Prices come from Reflector and refresh every minute. When the feed is down, the page says so and new quotes stay off. The site never shows saved or invented prices.
- A market appears only while its oracle publishes a price. Reflector has none for MATIC on Testnet, so the site shows 24 of the 25 markets in the contract.
- The site starts in dark mode. The theme and pause buttons remember your choice. With reduced motion set on your device, the artwork stays still.
- Fonts, icons and artwork are served locally, so no request reveals the market you selected. See [asset credits](../public/market-icons.txt).

## Trade with someone you know

You need two browser profiles, each with its own wallet.

1. In each profile choose **Connect wallet**, enter a passphrase of 10 or more characters and choose **Create local wallet**. For an external wallet, follow the [Stellar wallet steps](../README.md#stellar-wallets).
2. The first trader opens **Trade**, chooses **Buy** or **Sell**, sets the terms, and under **Trade with** picks **Someone I know**. Copy the request from **Private Quotes** and send it over a channel you trust. Anyone who has a request code can read the request.
3. The second trader pastes the code under **Private Quotes**, checks the terms, changes them if needed and sends an offer. The reply code can only be read by the vault that asked. The offer reserves notes in the second vault until it expires.
4. The first trader opens the reply, checks the final terms and accepts. One transaction opens both sides.
5. Either trader can leave early with **Portfolio → Leave early**, by asking the dealers or by sending a code to anyone.
6. After expiry either trader can choose **Settle privately**. Both payouts arrive as private notes.

**Disclosure receipt** exports the terms of one trade in plain text, for example for an accountant. Recompute the trade ID with `tradeId` in [src/protocol.ts](../src/protocol.ts) and compare it with the opening transaction. A receipt does not prove who owned the trade.

## Economics

Exposure divided by the current price gives the quantity, to six decimals. The multiplier on the ticket is exposure divided by premium. It describes notional leverage and does not predict a return.

A call pays the price at expiry minus the strike, and a put the reverse. Multiply by the quantity, round down to a millionth of a dollar and limit the result to the cap. The buyer receives that amount. The seller receives the premium plus the cap minus that amount. If no price is recorded, the buyer gets the premium back and the seller the cap.

### How a dealer sets a price

1. **Volatility** comes from real history: 30 days of hourly prices from Hyperliquid for crypto and gold, and 90 days of ECB rates from Frankfurter for currencies. Short options follow the last day, long ones mostly the last month. For ARS, dollar stablecoins and other markets without external history, the app can measure volatility from Reflector’s own observations.
2. **Fair value** is Black–Scholes. A capped option is one option bought and another sold where the payout reaches the cap.
3. **The spread** adds part of the volatility when the dealer sells and subtracts it when it buys.
4. **The firm quote** costs what the market can move in the two minutes that the price stands.
5. **Risk** costs more as the dealer's book in that market approaches its loss limit. A trade that reduces the risk gets a better price.

The dealer checks the live price against the oracle's and refuses to quote when they differ by more than 2%. [The pricing code](../src/pricing.ts) also gives the estimate on the ticket, so no dealer learns about a trade before you ask for quotes.

[dealers.json](../dealers.json) sets how each dealer trades:

| | Harbor | Meridian |
| --- | ---: | ---: |
| Largest payout per trade | $1,000 | $2,000 |
| Longest term | 14 days | 32 days |
| Volatility spread | 6% | 10% |
| Loss limit per market | $3,000 | $5,000 |

### What happens if BTC falls 50%?

Suppose BTC is at $100,000. A buyer pays $100 for a call on 0.01 BTC with a $100,000 strike and a $500 cap. A drop to $50,000 leaves the trade open. The buyer can still lose the whole premium, and nothing more.

| BTC at expiry | Buyer receives | Buyer's profit or loss |
| ---: | ---: | ---: |
| $50,000 | $0 | −$100 |
| $110,000 | $100 | $0 |
| $120,000 | $200 | +$100 |
| $200,000 | $500 | +$400 |

## Implementation

- **Contract.** One deployment holds the USDC, the notes, the trades and the prices. It has no owner and cannot be upgraded.
- **Notes.** A note is a Poseidon hash of an owner key, a salt and an amount. The contract keeps every note in a Merkle tree with room for 1,048,576 notes, and starts a new tree when one is full. Spending publishes a nullifier, which nobody can link to the note.
- **Five circuits.** `fund` pays for one side of a trade. `spend` withdraws, splits, joins or pays. `settle` computes the payout. `close` is one trader's consent to end a trade early. `transfer` hands a position to a new holder. All of them hide their notes among every note in the tree.
- **Reading the vault.** The browser downloads every note and nullifier and finds its own, so it never asks a server about them. It hashes the tree itself, which takes about 10 seconds per 100,000 notes on the first load. It does ask the RPC server about the status of its own trades.
- **Roots.** The contract accepts the last 256 roots, so a proof stays valid while other people use the vault.
- **Codes.** A request code contains the key that decrypts it. Replies use an ephemeral P-256 key exchange and AES-GCM. The saved vault and its backups use AES-GCM with a key from 600,000 rounds of PBKDF2-SHA256.
- **Selling a position.** The buyer pays with a private note, and the trade continues under a new ID. The counterparty does not have to agree, because the collateral already covers every outcome. The former holder still knows the terms.
- **Prices.** The contract asks Reflector for its price at the exact expiry. For BTC, ETH and XLM it also reads RedStone's ten latest prices and takes the closest within two hours. A difference above 5% emits `price_held` and records nothing. After two hours, a missing or disputed price is recorded as zero, which refunds both traders. All 25 prices go into the proof, so the market stays private.
- **Relay.** The website submits proofs and pays the network fee from its own accounts. It cannot change a proof, a payout or a recipient. It accepts 90 requests a minute, and 20 per visitor when the host reports their address.
- **Keeper.** It asks the relay to record prices 45 seconds after an expiry and retries missing ones. Every six hours it extends the contract's storage before Stellar archives it. It knows no trade secrets.
- **Dealers.** Each one runs the browser's own [trade steps](../src/vault/trades.ts), saves its secrets in `build/` before it answers, and settles its trades after expiry.

**Limits of the privacy.** Deposits and withdrawals show a wallet and an amount. Opening, closing, selling and settling show their times. Few people use the vault today, so matching amounts and times can still link them. The relay and the RPC server see your network address.

## Local development

`npm run live` runs the production build. For hot reload, run `npm run accounts` once, then start each process in its own terminal:

```sh
DEALER_URLS=http://127.0.0.1:3148,http://127.0.0.1:3149 npm run dev -- -H 127.0.0.1 -p 3147
npm run keeper
npm run dealer -- Harbor
npm run dealer -- Meridian
```

`npm run accounts` writes the keys to `.env.local`, which git ignores. It adds missing keys and never replaces one.

| Variable | Used by | Default |
| --- | --- | --- |
| `HOST`, `PORT` | `npm run live` | `127.0.0.1`, `3147` |
| `ORIGIN` | Keeper, dealers and browser checks, to find the app | `http://127.0.0.1:3147` |
| `DEALER_URLS` | The app, to find the dealers | Set by `npm run live` |
| `DEALER_HOST` | A dealer, to choose its network interface | `127.0.0.1` |
| `KEY_FILE` | Every process that signs | `.env.local` |
| `CLIENT_IP_HEADER` | The relay, to count requests per visitor behind a proxy | None |
| `CHROME` | Browser checks | Playwright's Chromium |
| `VARIAL` | `npm run browser:varial` | None |

## Run your own dealer

A dealer has no special rights in the contract. Add an entry to `dealers.json` with a new name and port and restart `npm run live`. It gets its own account and starts to compete. To run it on another machine, start `npm run dealer -- <name>` there and add its address to the app's `DEALER_URLS`.

## Test with the Varial wallet

Varial is the browser extension formerly called Freighter. This test uses the real one on Testnet:

1. Start the app with `npm run live` and install a browser with `npx playwright install chromium`.
2. Download the latest `build-*.zip` from [Varial's releases](https://github.com/stellar/freighter/releases) and unzip it.
3. Run `VARIAL=/path/to/the/folder npm run browser:varial`. A new browser window opens.
4. In that window, create a wallet, switch it to **Test Net** and choose **Fund with Friendbot**. Never import a real wallet.

The script then declines a connection and a signature, approves both, buys and deposits USDC, trades with a dealer and withdraws. It never handles the wallet's password.

## Host it

The [Dockerfile](../Dockerfile) runs the website, relay, keeper and both dealers in one container. Everything that must survive a restart is on one volume.

```sh
docker build -t option .
docker run -p 3147:3147 -v option:/app/build option
```

[fly.toml](../fly.toml) runs the same image on Fly.io with HTTPS. Any host works if it stays on, keeps the volume and serves HTTPS, which browsers need for the encryption that Option uses. Run one container only, because two copies of a dealer would spend the same notes. Back up the volume: it holds the dealers' money.

## Code map

| To change | Start here | What to preserve |
| --- | --- | --- |
| Prices and charts | [Market feeds](../src/markets.ts), [browser refresh](../src/app/use-market-data.ts), [volatility](../src/volatility.ts) | Show live prices or none. |
| Wallets | [Accounts and USDC](../src/vault/account.ts), [wallet providers](../src/vault/providers.ts), [signing](../src/vault/wallet.ts) | Most extension calls wait forever when it is missing, so check for it first. |
| Opening and settling | [Trades](../src/vault/trades.ts), [protocol](../src/protocol.ts), [ticket](../src/ticket.ts) | Amounts are integer micro-units. The order of terms and public signals must match the circuits. |
| Leaving early | [Exits](../src/vault/exits.ts), [bid checks](../src/vault/bids.ts) | Check what a bid really pays before consenting to it. |
| Notes and proofs | [Notes](../src/vault/notes.ts), [tree](../src/tree.ts), [circuits](../circuits) | Save new secrets before sending anything. |
| The dealers | [Limits and quotes](../src/dealer/policy.ts), [risk](../src/dealer/risk.ts), [inventory and settlement](../src/dealer/dealer.ts) | Two quotes never share a note. |
| Stellar transactions | [Contract calls](../src/chain.ts), [relay](../src/server/relay.ts), [keeper](../src/server/snapshots.ts), [storage](../src/server/preserve.ts) | A lost response can mean that the network accepted the transaction. Check before sending again. |
| The ledger view | [Decoder](../src/evidence.ts), [comparison](../src/app/chain-view.tsx) | Read values from the transaction, never from the saved trade. |
| The contract | [Interface](../contracts/src/lib.rs), [vault](../contracts/src/vault.rs), [tree](../contracts/src/tree.rs), [oracle](../contracts/src/oracle.rs), [tests](../contracts/src/test.rs) | Terms never reach storage or events. Append error codes and [explain them](../src/contract-errors.ts). |
| Networks | [networks.json](../src/networks.json), [deployment.json](../src/deployment.json) | One place for every address. |

## Reproduce the contract build

Install [rustup](https://rustup.rs) and Stellar CLI 30.1.0, then run:

```sh
bash scripts/build.sh
git diff --exit-code SHA256SUMS contracts/option.wasm
```

No output from the second command means that your build matches the shipped file byte for byte. To compare it with the deployed contract:

```sh
stellar contract fetch --network testnet --id "$(node -p 'require("./src/deployment.json").id')" --out-file build/deployed.wasm
cmp build/deployed.wasm contracts/option.wasm
```

## Check the proving keys

Whoever knows the randomness behind a Groth16 key can forge proofs. It is made in steps so that one honest participant is enough:

1. The [public powers of tau](https://github.com/privacy-scaling-explorations/perpetualpowersoftau), which many independent people contributed to.
2. Contributions for these circuits. Each uses fresh randomness that is never written down.
3. A [drand](https://drand.love) beacon round that was fixed before it existed.

```sh
npm run ceremony verify
```

This compiles the circuits, checks every step in [the transcript](../ceremony/transcript.json) and compares the result with the keys in the browser and in the contract. **So far only the maintainer has contributed to step 2.** Anyone holding real money in this contract would need outside contributors there. To add some, pass the `ceremony` folder along:

```sh
npm run ceremony start                  # once
npm run ceremony contribute "Your name" # each person, on their own machine
npm run ceremony finish                 # once
```

New keys need `npm run fixture`, `cargo fmt` in `contracts`, and a new deployment.

## Deploy a separate instance

Install rustup and Stellar CLI 30.1.0, run `npm run deploy` and rebuild the app. The script writes the new address into `src/deployment.json`. Notes and trades stay with the old instance. Testnet resets now and then, and needs a new deployment afterwards.

For another network, add its addresses to `src/networks.json` and run `bash scripts/deploy.sh <network>`.
