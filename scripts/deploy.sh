set -eu
node scripts/accounts.mjs
bash scripts/build.sh
export STELLAR_ACCOUNT="$(sed -n 's/^SPONSOR_SECRET=//p' .env.local)"
id=$(stellar contract deploy --wasm contracts/target/wasm32v1-none/release/option.wasm --network testnet)
[[ "$id" =~ ^C[A-Z2-7]{55}$ ]]
echo "{\"id\":\"$id\"}" >src/deployment.json
echo "$id"
