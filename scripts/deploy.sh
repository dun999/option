#!/usr/bin/env bash
# Build, deploy to a network from src/networks.json and point the app at it.
set -euo pipefail
cd "$(dirname "$0")/.."
network="${1:-testnet}"
if [ "$network" = testnet ]; then npx tsx scripts/accounts.ts; fi
bash scripts/build.sh
STELLAR_ACCOUNT="$(sed -n 's/^SPONSOR_SECRET=//p' .env.local)"
export STELLAR_ACCOUNT
setting() { node -p "const n=require('./src/networks.json')['$network']; $1"; }
config=$(setting 'JSON.stringify({ token: n.usdc.contract, crypto_feed: n.oracles.crypto, fiat_feed: n.oracles.fiat, reference_feed: n.oracles.reference })')
id=$(stellar contract deploy --wasm contracts/option.wasm \
  --rpc-url "$(setting n.rpc)" --network-passphrase "$(setting n.passphrase)" \
  -- --config "$config")
[[ "$id" =~ ^C[A-Z2-7]{55}$ ]]
echo "{\"network\":\"$network\",\"id\":\"$id\"}" >src/deployment.json
echo "$id"
