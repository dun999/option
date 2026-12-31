# Option

**Private options on Stellar Testnet. Get leverage without liquidation.**

Option is for traders who want to hedge or take a position without publishing their strategy. For example, a miner who needs to sell BTC next month can buy a put to protect against a drop. Dealers compete on price while the strike, size and premium stay off the public ledger.

Buyers pay a premium for exposure to a larger amount of crypto, forex or gold. Sellers lock the maximum payout. Both sides fund the trade upfront, so there are no margin calls or liquidations. The buyer can lose the entire premium and the payout is capped.

![The trade ticket with a live BTC price, the payoff at expiry and the terms of a call](docs/trade.png)

[How to run](#how-to-run) · [Make a trade](#make-a-trade) · [Why Stellar](#why-stellar) · [Testnet evidence](#verify-it-on-testnet) · [Wallets](#stellar-wallets)

## How to run

Use **Node.js 24** (or 22.12+ in the 22.x series), npm, a current browser and an internet connection. **No API key, seed phrase, funded account or environment file is required.** The contract is deployed and the proving keys are included.

```sh
git clone https://github.com/dun999/option.git
cd option
npm ci
npm run live
```

Wait for **Open http://127.0.0.1:3147/market#trade** in the terminal. The first start builds the app, creates disposable Testnet accounts, funds two dealers and starts the fee relay and price keeper. Keep the terminal running through settlement. Press `Ctrl+C` to stop.

This uses **Stellar Testnet**. All XLM and USDC here have no real value. The app generates its own keys locally. Keep `.env.local`, `build/` and wallet backups private.

## Make a trade

1. Open the [trade ticket](http://127.0.0.1:3147/market#trade). Leave the default BTC call and **5M** expiry selected. Click **Get firm quotes**.
2. Choose a new vault passphrase of at least 10 characters and click **Create local wallet**. The browser gets free XLM from Friendbot, exchanges it for Testnet USDC and deposits $1,000 into the vault.
3. Click **Get firm quotes** again. Compare the offers, review the terms and click **Accept and pay** before the countdown ends.
4. In **Portfolio**, open **What the chain sees**. Compare your terms with the live transaction, then follow **Opening transaction** to Stellar Expert.
5. For a quick round trip, choose **Leave early** and accept a bid if available. To see settlement, keep the position open. The app rounds expiry up to a five-minute boundary, so **5M** expires 5–10 minutes after the request. A dealer normally settles about a minute later.
6. Once the position ends, open **Vault**, choose **Max** under **Private balance** and **Withdraw** to the default address. The private balance should reach zero and the public USDC balance should increase.

To sell an option, choose **Sell** before requesting quotes. To negotiate directly, follow the [two-wallet walkthrough](docs/guide.md#trade-with-someone-you-know).

## Why Stellar

Stellar handles funding, collateral and settlement on one network. The browser exchanges XLM for USDC on Stellar’s exchange. A [Soroban contract](contracts/src/lib.rs) holds the USDC and verifies Groth16 proofs generated in the browser.

- **Open.** The browser and dealer each prove they can pay from private balances called notes. A fee relay submits both proofs. One transaction locks both amounts or neither.
- **Price.** The keeper asks the contract to record Reflector prices across all markets, hiding which one matters. For BTC, ETH and XLM, a RedStone price within two hours of expiry can veto a discrepancy above 5%.
- **Settle.** A proof checks the payout against the committed terms and the recorded price. The contract issues private notes to both sides. If no valid price is recorded within two hours, the refund path returns each side’s stake.

## Verify it on Testnet

| Contract | Stellar Testnet ID |
| --- | --- |
| Option | [`CDMYZ2QWYQCVHSJW5Z6XFFRCD4UA3YVKCDB2QMX5LXQIWWE6WNFKWDRZ`](https://lab.stellar.org/r/testnet/contract/CDMYZ2QWYQCVHSJW5Z6XFFRCD4UA3YVKCDB2QMX5LXQIWWE6WNFKWDRZ) |
| USDC | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |

The [network configuration](src/networks.json) lists all three oracle contract IDs. The [deployment file](src/deployment.json) selects the active contract.

The home page shows a BTC call with deliberately disclosed terms. The buyer paid $20 and the seller locked $100. BTC finished at $51,216.496601 against a $51,210 strike. Multiplying the difference by 0.195274 BTC and rounding down to six decimals gives **1.268617 USDC** to the buyer. The seller received **118.731383 USDC**. Together they account for all 120 USDC.

| Step | Transaction hash on Stellar Expert |
| --- | --- |
| Deploy Option | [`9830ae464b8ae12e73a49f3f22ea3508fa582ae1bfb4a0bdda1ccdf6830e8345`](https://stellar.expert/explorer/testnet/tx/9830ae464b8ae12e73a49f3f22ea3508fa582ae1bfb4a0bdda1ccdf6830e8345) |
| Open the call | [`edb54550825e7eb3126a50382918a7ab85659f74c69a2d06d01fce4242d8e4b8`](https://stellar.expert/explorer/testnet/tx/edb54550825e7eb3126a50382918a7ab85659f74c69a2d06d01fce4242d8e4b8) |
| Record expiry prices | [`e7f59b1fd4ea5f67aa4f3d09e515cfbb584f5ccfe7a906f2b03373b9a6885aa6`](https://stellar.expert/explorer/testnet/tx/e7f59b1fd4ea5f67aa4f3d09e515cfbb584f5ccfe7a906f2b03373b9a6885aa6) |
| Settle | [`666f7194003d708d27203afff0d4debc3932cf453f56cf447b71bc15c85a45f3`](https://stellar.expert/explorer/testnet/tx/666f7194003d708d27203afff0d4debc3932cf453f56cf447b71bc15c85a45f3) |
| Buyer withdraws | [`e149cb3071c95e8cc15e8f1de50a82608e0698e79536c919b92eebaf05647727`](https://stellar.expert/explorer/testnet/tx/e149cb3071c95e8cc15e8f1de50a82608e0698e79536c919b92eebaf05647727) |
| Seller withdraws | [`8914ae22f5d4c643e480d0afa7770c52ec40d6d519f85d426191682f84b4ae49`](https://stellar.expert/explorer/testnet/tx/8914ae22f5d4c643e480d0afa7770c52ec40d6d519f85d426191682f84b4ae49) |

![The disclosed BTC call beside its public Stellar transaction](docs/ledger-view.png)

[More transactions and test results](VERIFICATION.md) · [Pricing, circuits and oracle rules](docs/guide.md#implementation)

## Stellar wallets

The local wallet covers the full walkthrough. To use another wallet, select **Connect wallet** and enter a new local vault passphrase. Choose **Varial (formerly Freighter), xBull, Albedo, Rabet, Hana or Scopuly**, then click the corresponding **Connect** button. Use a single-signer Stellar account starting with `G` and a wallet version that supports Testnet and Soroban transactions. Only Varial has a recorded test with the real wallet, on the previous version of Option. See [known gaps](VERIFICATION.md#known-gaps).

In **Vault**, create the Testnet account with free XLM if needed, then **Exchange** XLM and **Deposit** USDC. Approve each transaction in the wallet. The wallet signs the public funding steps. The browser keeps the private notes. Save an **Encrypted backup** after each balance change. Reconnecting the wallet alone cannot recover the notes.

## Limits and troubleshooting

- **Privacy.** The quote server, requested dealers and anyone with a request code can read the request. Both traders know the agreed terms. Expiry, transaction timing, deposits and withdrawals are public. Matching times and amounts can link activity.
- **Trust.** Both default dealers run locally. The contract is unaudited and the proving keys have one contributor. Only BTC, ETH and XLM have a second price source. See the [key ceremony](docs/guide.md#check-the-proving-keys).
- **Funding interrupted.** If startup fails, rerun `npm run live` to reuse the generated accounts. If browser funding stops, open **Vault → Sync** and check balances before retrying. Never resend an unconfirmed transaction.
- **No quotes.** Wait for live prices and both dealers. Use `npm run live` for trading. `npm run preview` starts only the website.
- **Port occupied.** Free ports 3147–3149 or change the web port with `PORT=3200 npm run live` and the dealer ports in [dealers.json](dealers.json).

## Development

Run `npm run check` for formatting, types, unit tests, real proofs and the production build. [AGENTS.md](AGENTS.md) lists the browser and contract checks. See the [development guide](docs/guide.md) for the code map and deployment steps.

[GPL-3.0](LICENSE) · [Asset credits](public/market-icons.txt)
