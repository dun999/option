import { Keypair } from "@stellar/stellar-sdk";
import fs from "node:fs";
if (!fs.existsSync(".env.local")) {
  const accounts = ["SPONSOR", "BUYER", "SELLER"].map((role) => [
    role,
    Keypair.random(),
  ]);
  fs.writeFileSync(
    ".env.local",
    accounts.map(([role, k]) => role + "_SECRET=" + k.secret()).join("\n") +
      "\n",
    { flag: "wx", mode: 0o600 },
  );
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

for (const role of ["SPONSOR", "BUYER", "SELLER"]) {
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
