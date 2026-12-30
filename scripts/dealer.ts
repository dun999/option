import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { Keypair } from "@stellar/stellar-sdk";
import { calls, read, recentNotes, send } from "../src/chain";
import { createDealer } from "../src/dealer/dealer";
import { createDealerServer } from "../src/dealer/http";
import deployment from "../src/deployment.json";
import { createMarketCache } from "../src/market-cache";
import { markets } from "../src/markets";
import { now } from "../src/protocol";
import { writePrivateJson } from "../src/server/private-file";
import { prove } from "../src/server/prover";
import { isVault, type State } from "../src/vault/model";
import { createRelayClient } from "../src/vault/relay-client";
import { ledger, syncVault } from "../src/vault/sync";

const PORT = Number(process.env.DEALER_PORT ?? 3148);
const ORIGIN = process.env.ORIGIN ?? "http://127.0.0.1:3147";
const MAINTENANCE_MS = 10_000;

const log = (...message: unknown[]) => console.log("Dealer ·", ...message);

// The dealer's notes belong to one deployment, so a redeploy starts fresh.
function createStore(address: string) {
  const path = `build/dealer-${deployment.id}.json`;
  return {
    load(): State | undefined {
      if (!existsSync(path)) return;
      const saved: unknown = JSON.parse(readFileSync(path, "utf8"));
      if (!isVault(saved) || saved.address !== address)
        throw Error(`${path} belongs to another dealer key. Move it first.`);
      return saved;
    },
    save(state: State) {
      mkdirSync("build", { recursive: true });
      writePrivateJson(path, state);
    },
  };
}

async function run() {
  if (!process.env.DEALER_SECRET) process.loadEnvFile(".env.local");
  const secret = process.env.DEALER_SECRET;
  if (!secret) throw Error("Missing DEALER_SECRET. Run npm run accounts.");
  const signer = Keypair.fromSecret(secret);
  const address = signer.publicKey();
  const dealer = createDealer({
    account: {
      address,
      balance: () => read(calls.balance(address)),
      faucet: () => send(signer, calls.faucet(address)),
      deposit: (note) => send(signer, calls.deposit(address, note)),
    },
    client: {
      prove,
      recent: recentNotes,
      // Settle through the public relay, so the dealer's address never appears
      // on a trade.
      relay: createRelayClient(ORIGIN + "/api/relay"),
      ledger,
    },
    sync: (state) => syncVault(state),
    markets: createMarketCache(markets),
    store: createStore(address),
    now,
    log,
  });

  createDealerServer(dealer, now, log).listen(PORT, "127.0.0.1", () =>
    log(`Quoting on http://127.0.0.1:${PORT}`),
  );
  while (true) {
    await dealer
      .maintain()
      .catch((error) => log("Retrying maintenance.", error.message));
    await wait(MAINTENANCE_MS);
  }
}

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
