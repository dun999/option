import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { createDealer } from "../src/dealer/dealer";
import { createDealerServer } from "../src/dealer/http";
import { createMarketCache } from "../src/market-cache";
import { markets } from "../src/markets";
import { contractId } from "../src/network";
import { now } from "../src/protocol";
import { writePrivateJson } from "../src/server/private-file";
import { prove } from "../src/server/prover";
import { balances, deposit, signWith } from "../src/vault/account";
import { createLedger } from "../src/vault/ledger";
import { isVault, type State } from "../src/vault/model";
import { createRelayClient } from "../src/vault/relay-client";
import { livePrices } from "../src/volatility";
import { dealerRole, loadEnv, profiles, secretOf } from "./env";

const ORIGIN = process.env.ORIGIN ?? "http://127.0.0.1:3147";
const HOST = process.env.DEALER_HOST ?? "127.0.0.1";
const MAINTENANCE_MS = 10_000;

// The dealer's notes belong to one deployment, so a redeploy starts fresh.
function createStore(name: string, address: string) {
  const path = `build/dealer-${name.toLowerCase()}-${contractId}.json`;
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
  loadEnv();
  const all = profiles();
  const profile = all.find(({ name }) => name === process.argv[2]);
  if (!profile)
    throw Error(
      `Choose a dealer: ${all.map(({ name }) => name).join(" or ")}.`,
    );
  const log = (...message: unknown[]) =>
    console.log(`${profile.name} ·`, ...message);
  const signer = secretOf(dealerRole(profile));
  const address = signer.publicKey();
  const readMarkets = createMarketCache(markets);
  const dealer = createDealer({
    profile,
    account: {
      address,
      balance: async () => (await balances(address)).usdc ?? 0n,
      deposit: (note) => deposit(address, note, signWith(signer)),
    },
    client: {
      prove,
      // Send through the public relay, so the dealer's address never appears
      // on a trade.
      relay: createRelayClient(ORIGIN + "/api/relay"),
      ledger: createLedger(),
    },
    async market() {
      const [data, live] = await Promise.all([
        readMarkets(),
        livePrices().catch(() => ({})),
      ]);
      return { data, live, time: Date.now() };
    },
    store: createStore(profile.name, address),
    now,
    log,
  });

  const listening = createDealerServer(dealer, profile, now, log).listen(
    profile.port,
    HOST,
  );
  await once(listening, "listening").catch((error) => {
    throw error.code === "EADDRINUSE"
      ? Error(
          `Port ${profile.port} is in use. Stop the other program, or change ${profile.name}'s port in dealers.json.`,
        )
      : error;
  });
  log(`Quoting on http://${HOST}:${profile.port}`);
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
