set -eu
export PATH="$PWD/node_modules/.bin:$PATH"
mkdir -p build public/zk
cp node_modules/snarkjs/build/snarkjs.min.js public/zk/
for name in fund settle exit; do
  circom2 circuits/$name.circom --O2 -l node_modules --r1cs --wasm -o build
  cp build/${name}_js/$name.wasm public/zk/
  if [ "${COMPILE_ONLY:-}" != 1 ]; then
    if [ ! -f build/dev.ptau ]; then bash scripts/tau.sh; fi
    snarkjs groth16 setup build/$name.r1cs build/dev.ptau build/$name.zkey
    snarkjs zkey contribute build/$name.zkey public/zk/$name.zkey -e="$(openssl rand -hex 64)"
    snarkjs zkey export verificationkey public/zk/$name.zkey public/zk/$name.json
  fi
done
