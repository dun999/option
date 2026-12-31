import { network } from "../src/network";
import { fmt, units } from "../src/protocol";
import { balances, createAccount, signWith, swap } from "../src/vault/account";
import { createMissing, dealerRole, profiles, secretOf } from "./env";

// Create the accounts that run the venue: fee sponsors, dealers, and two traders
// for the command-line demo. Testnet gives each one free XLM. Dealers and
// traders exchange most of theirs for USDC on Stellar's own exchange.
// The web server uses the first three. The demo pays its own fees, because two
// processes must not send from one account.
const SPONSORS = ["SPONSOR", "SPONSOR_2", "SPONSOR_3", "DEMO_SPONSOR"];
const TRADERS = ["BUYER", "SELLER"];
const KEEP = BigInt(units(200));
const ENOUGH_USDC = BigInt(units(1000));

async function prepare(role: string, needsDollars: boolean) {
  const signer = secretOf(role);
  const address = signer.publicKey();
  let held = await balances(address);
  if (held.xlm === undefined) {
    await createAccount(address);
    held = await balances(address);
  }
  const spare = (held.xlm ?? 0n) - KEEP;
  if (needsDollars && (held.usdc ?? 0n) < ENOUGH_USDC && spare > KEEP) {
    await swap(address, spare, signWith(signer));
    held = await balances(address);
  }
  const amounts = [
    `${fmt(held.xlm ?? 0n).toFixed(0)} XLM`,
    ...(needsDollars ? [`${fmt(held.usdc ?? 0n).toFixed(2)} USDC`] : []),
  ];
  console.log(role.padEnd(16), address, amounts.join(" · "));
}

async function run() {
  if (!network.friendbot)
    throw Error(`Fund the accounts on ${network.name} yourself.`);
  const dealers = profiles().map(dealerRole);
  const roles = [...SPONSORS, ...dealers, ...TRADERS];
  createMissing(roles);
  const results = await Promise.allSettled(
    roles.map((role) => prepare(role, !SPONSORS.includes(role))),
  );
  const failures = results.flatMap((result, index) =>
    result.status === "rejected"
      ? [`${roles[index]} setup failed. ${result.reason.message}`]
      : [],
  );
  if (failures.length)
    throw Error(
      [
        ...failures,
        "Keep .env.local private. Retry with npm run accounts. To look around without accounts, run npm run preview.",
      ].join("\n"),
    );
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
