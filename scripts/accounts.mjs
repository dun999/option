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
for (const role of ["SPONSOR", "BUYER", "SELLER"]) {
  const addr = Keypair.fromSecret(process.env[role + "_SECRET"]).publicKey();
  console.log(role, addr);
  let result = await fetch(
    "https://horizon-testnet.stellar.org/accounts/" + addr,
  );
  if (result.status === 404) {
    result = await fetch("https://friendbot.stellar.org/?addr=" + addr);
  }
  if (!result.ok) throw Error(await result.text());
}
