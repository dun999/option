#!/usr/bin/env bash
# Compile the circuits and refresh the copies the browser downloads.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/circuits public/zk
cp node_modules/snarkjs/build/snarkjs.min.js public/zk/
for name in fund spend settle close transfer; do
  node_modules/.bin/circom2 circuits/$name.circom --O2 -l node_modules --r1cs --wasm -o build/circuits >/dev/null &
done
wait
for name in fund spend settle close transfer; do
  cp build/circuits/${name}_js/$name.wasm public/zk/
done
