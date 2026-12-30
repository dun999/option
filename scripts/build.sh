#!/usr/bin/env bash
# Build the contract and refresh the shipped Wasm and its checksum. The
# compiler version comes from contracts/rust-toolchain.toml.
set -euo pipefail
export PATH="/usr/bin:$PATH"
cd "$(dirname "$0")/.."
(cd contracts && stellar contract build)
cp contracts/target/wasm32v1-none/release/option.wasm contracts/option.wasm
if command -v sha256sum >/dev/null; then sum=(sha256sum); else sum=(shasum -a 256); fi
sums=$(cut -c67- SHA256SUMS | xargs "${sum[@]}")
echo "$sums" >SHA256SUMS
