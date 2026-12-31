// Make the Groth16 keys in public steps that anyone can join and check.
//
//   start              keys from the public powers of tau, nobody's secret yet
//   contribute <name>  mix in fresh randomness; one honest person is enough
//   finish             seal the keys with a future drand beacon and publish them
//   verify             check every step against the circuits
//
// Contributors pass the ceremony folder along. Each one runs `contribute` on
// their own machine, and nobody has to trust the others.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { zKey } from "snarkjs";

export const circuits = ["fund", "spend", "settle", "close", "transfer"];
const TAU = {
  file: "build/ppot_0080_14.ptau",
  url: "https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_14.ptau",
  sha256: "3ca1149e9349b22b0ee0649399cfb787677129b7b1189d1899fc0d615d9583db",
};
const DRAND =
  "https://api.drand.sh/8990e7a9aaed2ffed73dbd7092123d6f289930540d7651336225dc172e51b2ce/public/";
const BEACON_POWER = 10;
const FOLDER = "ceremony";
const RECORD = FOLDER + "/transcript.json";
const key = (name) => `${FOLDER}/${name}.zkey`;
const r1cs = (name) => `build/circuits/${name}.r1cs`;

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function tau() {
  if (!existsSync(TAU.file)) {
    console.log("Downloading", TAU.url);
    const response = await fetch(TAU.url);
    if (!response.ok) throw Error(`The mirror returned ${response.status}.`);
    await mkdir("build", { recursive: true });
    await writeFile(TAU.file, Buffer.from(await response.arrayBuffer()));
  }
  if ((await sha256(TAU.file)) !== TAU.sha256)
    throw Error(`${TAU.file} is not the published file. Delete it and retry.`);
  return TAU.file;
}

const load = async () => JSON.parse(await readFile(RECORD, "utf8"));
const save = (record) =>
  writeFile(RECORD, JSON.stringify(record, null, 2) + "\n");
const hex = (bytes) => Buffer.from(bytes).toString("hex");

async function beacon(round) {
  for (;;) {
    const response = await fetch(DRAND + round).catch(() => undefined);
    if (response?.ok) return response.json();
    await wait(3000);
  }
}

// The contract reads one binary key per circuit: alpha, beta, gamma, delta,
// then one point per signal.
const word = (n) => BigInt(n).toString(16).padStart(64, "0");
const g1 = (p) => word(p[0]) + word(p[1]);
const g2 = (p) =>
  p
    .slice(0, 2)
    .map(([a, b]) => word(b) + word(a))
    .join("");
export const packKey = (vk) =>
  Buffer.from(
    g1(vk.vk_alpha_1) +
      [vk.vk_beta_2, vk.vk_gamma_2, vk.vk_delta_2].map(g2).join("") +
      vk.IC.map(g1).join(""),
    "hex",
  );

async function start() {
  if (existsSync(RECORD))
    throw Error(`Move ${FOLDER} away first. It holds a finished ceremony.`);
  const file = await tau();
  await mkdir(FOLDER, { recursive: true });
  for (const name of circuits) await zKey.newZKey(r1cs(name), file, key(name));
  await save({ tau: TAU.url, sha256: TAU.sha256, contributions: [] });
}

async function contribute(who) {
  if (!who) throw Error("Add a public name: contribute <name>");
  const record = await load();
  if (record.beacon) throw Error("This ceremony is finished.");
  const hashes = {};
  for (const name of circuits) {
    const next = key(name) + ".next";
    // The randomness exists only in this process. Nothing writes it down.
    hashes[name] = hex(
      await zKey.contribute(key(name), next, who, hex(randomBytes(64))),
    );
    await rename(next, key(name));
  }
  record.contributions.push({ name: who, hashes });
  await save(record);
}

async function finish() {
  const record = await load();
  if (!record.contributions.length) throw Error("Nobody has contributed yet.");
  if (!record.beacon) {
    // Commit to a round that does not exist yet, so nobody can choose it.
    const { round } = await beacon("latest");
    record.beacon = { source: DRAND, round: round + 2 };
    await save(record);
  }
  const { randomness } = await beacon(record.beacon.round);
  record.beacon.randomness = randomness;
  for (const name of circuits) {
    const final = `public/zk/${name}.zkey`;
    await zKey.beacon(key(name), final, "drand", randomness, BEACON_POWER);
    await copyFile(final, key(name));
    const vk = await zKey.exportVerificationKey(final);
    await writeFile(`public/zk/${name}.json`, JSON.stringify(vk, null, 1));
    await writeFile(`contracts/src/${name}.vk`, packKey(vk));
  }
  await save(record);
}

async function verify() {
  const record = JSON.parse(await readFile(RECORD, "utf8"));
  const file = await tau();
  const { randomness } = await beacon(record.beacon.round);
  if (randomness !== record.beacon.randomness)
    throw Error("The beacon does not match drand.");
  await Promise.all(
    circuits.map(async (name) => {
      const steps = [];
      const log = {
        info: (line) => steps.push(line),
        warn() {},
        debug() {},
        error: console.error,
      };
      const final = `public/zk/${name}.zkey`;
      if (!(await zKey.verifyFromR1cs(r1cs(name), file, final, log)))
        throw Error(`${name} does not follow from the circuit.`);
      const text = steps.join("\n").replace(/\s+/g, " ");
      for (const { name: who, hashes } of record.contributions)
        if (!text.replaceAll(" ", "").includes(hashes[name]))
          throw Error(`${name} is missing the step by ${who}.`);
      if (!text.replaceAll(" ", "").includes(randomness))
        throw Error(`${name} was not sealed with the beacon.`);
      const vk = await zKey.exportVerificationKey(final);
      const shipped = await readFile(`contracts/src/${name}.vk`);
      if (!packKey(vk).equals(shipped))
        throw Error(`The contract holds another key for ${name}.`);
      console.log(
        `${name} · matches the circuit, ${record.contributions.length} contributions and the beacon`,
      );
    }),
  );
}

const steps = { start, contribute, finish, verify };
const [step, ...args] = process.argv.slice(2);
if (!steps[step]) {
  console.error("Use start, contribute <name>, finish or verify.");
  process.exit(1);
}
execFileSync("bash", ["scripts/circuits.sh"], { stdio: "inherit" });
steps[step](...args).then(
  () => process.exit(0),
  (error) => {
    console.error(error.message);
    process.exit(1);
  },
);
