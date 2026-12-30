import { Keypair } from "@stellar/stellar-sdk";
import fs from "node:fs";
const roles = ["SPONSOR", "DEALER", "BUYER", "SELLER"];

// Add only the keys that are missing. Never replace one that may hold a
// position.
const saved = fs.existsSync(".env.local")
  ? fs.readFileSync(".env.local", "utf8")
  : "";
const missing = roles.filter((role) => !saved.includes(role + "_SECRET="));
if (missing.length) {
  const separator = saved && !saved.endsWith("\n") ? "\n" : "";
  const lines = missing.map(
    (role) => role + "_SECRET=" + Keypair.random().secret() + "\n",
  );
  fs.appendFileSync(".env.local", separator + lines.join(""), { mode: 0o600 });
}
process.loadEnvFile(".env.local");
async function request(service, url) {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(30000) });
  } catch (error) {
    const reason = error.cause?.code || error.name;
    throw Error(`Cannot reach ${service} at ${new URL(url).host} (${reason}).`);
  }
}

async function fund(role) {
  const address = Keypair.fromSecret(process.env[role + "_SECRET"]).publicKey();
  const account = await request(
    "Stellar Testnet Horizon",
    "https://horizon-testnet.stellar.org/accounts/" + address,
  );
  if (account.status === 404) {
    const funding = await request(
      "Friendbot",
      "https://friendbot.stellar.org/?addr=" + address,
    );
    if (!funding.ok) throw Error(`Friendbot returned HTTP ${funding.status}.`);
  } else if (!account.ok)
    throw Error(`Stellar Testnet Horizon returned HTTP ${account.status}.`);
  console.log(role, address);
}

const results = await Promise.allSettled(roles.map(fund));
const failures = results.flatMap(({ reason }, index) =>
  reason ? [`${roles[index]} setup failed. ${reason.message}`] : [],
);
if (failures.length) {
  console.error(failures.join("\n"));
  console.error(
    "Keep .env.local private. Retry with npm run accounts. To explore without funding, run npm run preview.",
  );
  process.exitCode = 1;
}
