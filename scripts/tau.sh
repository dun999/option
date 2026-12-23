set -eu
mkdir -p build
snarkjs powersoftau new bn128 12 build/start.ptau
snarkjs powersoftau contribute build/start.ptau build/random.ptau -e="$(openssl rand -hex 64)"
snarkjs powersoftau prepare phase2 build/random.ptau build/dev.ptau
rm build/start.ptau build/random.ptau
