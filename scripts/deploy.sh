#!/usr/bin/env bash
# Build, deploy to Testnet and point the app at the new contract.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/accounts.mjs
bash scripts/build.sh
STELLAR_ACCOUNT="$(sed -n 's/^SPONSOR_SECRET=//p' .env.local)"
export STELLAR_ACCOUNT
id=$(stellar contract deploy --wasm contracts/option.wasm --network testnet)
[[ "$id" =~ ^C[A-Z2-7]{55}$ ]]
echo "{\"id\":\"$id\"}" >src/deployment.json
echo "$id"
