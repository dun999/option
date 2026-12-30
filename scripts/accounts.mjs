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

for (const role of roles) {
  try {
    const addr = Keypair.fromSecret(process.env[role + "_SECRET"]).publicKey();
    console.log(role, addr);
    let service = "Stellar Testnet Horizon";
    let result = await request(
      service,
      "https://horizon-testnet.stellar.org/accounts/" + addr,
    );
    if (result.status === 404) {
      service = "Friendbot";
      result = await request(
        service,
        "https://friendbot.stellar.org/?addr=" + addr,
      );
    }
    if (!result.ok) throw Error(`${service} returned HTTP ${result.status}.`);
  } catch (error) {
    console.error(`${role} setup failed. ${error.message}`);
    console.error(
      "Keep .env.local private. Retry with npm run accounts. To explore without funding, run npm run preview.",
    );
    process.exitCode = 1;
    break;
  }
}
