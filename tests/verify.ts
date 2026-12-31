import { readFileSync } from "node:fs";
import { groth16 } from "snarkjs";
import type { Proof } from "../src/protocol";

// The reverse of `pack`, so that a simulated ledger can check real proofs.
function unpackProof({ p }: Proof) {
  const words = (p.match(/.{64}/g) ?? []).map((word) =>
    BigInt("0x" + word).toString(),
  );
  const [ax, ay, bx1, bx0, by1, by0, cx, cy] = words;
  return {
    protocol: "groth16",
    curve: "bn128",
    pi_a: [ax, ay, "1"],
    pi_b: [
      [bx0, bx1],
      [by0, by1],
      ["1", "0"],
    ],
    pi_c: [cx, cy, "1"],
  };
}

export async function verifyProof(circuit: string, proof: Proof) {
  const key = JSON.parse(readFileSync(`public/zk/${circuit}.json`, "utf8"));
  return groth16.verify(key, proof.s, unpackProof(proof));
}
