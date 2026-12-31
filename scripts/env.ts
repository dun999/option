import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { isProfile, type Profile } from "../src/dealer/profile";

// Git ignores this file. A container keeps it on its volume instead, so that a
// new version of the app still has the same accounts.
const FILE = process.env.KEY_FILE ?? ".env.local";

export function loadEnv() {
  if (existsSync(FILE)) process.loadEnvFile(FILE);
}

export function profiles(): Profile[] {
  const value: unknown = JSON.parse(readFileSync("dealers.json", "utf8"));
  if (
    !Array.isArray(value) ||
    !value.every(isProfile) ||
    new Set(value.map(({ port }) => port)).size !== value.length
  )
    throw Error("dealers.json has an invalid dealer or a repeated port.");
  return value;
}

export const dealerRole = ({ name }: Profile) =>
  "DEALER_" + name.toUpperCase().replaceAll("-", "_");

export function secretOf(role: string) {
  const secret = process.env[role + "_SECRET"];
  if (!secret) throw Error(`Missing ${role}_SECRET. Run npm run accounts.`);
  return Keypair.fromSecret(secret);
}

// Add only the keys that are missing. Never replace one that may hold money.
export function createMissing(roles: string[]) {
  loadEnv();
  const missing = roles.filter((role) => !process.env[role + "_SECRET"]);
  if (!missing.length) return;
  const saved = existsSync(FILE) ? readFileSync(FILE, "utf8") : "";
  const separator = saved && !saved.endsWith("\n") ? "\n" : "";
  const lines = missing.map(
    (role) => `${role}_SECRET=${Keypair.random().secret()}\n`,
  );
  appendFileSync(FILE, separator + lines.join(""), { mode: 0o600 });
  loadEnv();
}
