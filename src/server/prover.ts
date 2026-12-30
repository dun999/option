import { join } from "node:path";
import { groth16 } from "snarkjs";
import { pack, type Prove } from "../protocol";

// The same circuits and proving keys the browser downloads, read from disk.
const file = (name: string) => join("public", "zk", name);

export async function fullProve(
  ...[name, witness]: Parameters<Prove>
): ReturnType<typeof groth16.fullProve> {
  return groth16.fullProve(
    witness,
    file(name + ".wasm"),
    file(name + ".zkey"),
    undefined,
    undefined,
    { singleThread: true },
  );
}

export const prove: Prove = async (name, witness) =>
  pack(await fullProve(name, witness));
