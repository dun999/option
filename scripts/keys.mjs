import fs from "node:fs";
const word = (n) => BigInt(n).toString(16).padStart(64, "0");
const one = (p) => word(p[0]) + word(p[1]);
const two = (p) =>
  p
    .slice(0, 2)
    .map(([a, b]) => word(b) + word(a))
    .join("");
for (let name of ["fund", "exit", "settle"]) {
  const vk = JSON.parse(fs.readFileSync("public/zk/" + name + ".json"));
  fs.writeFileSync(
    "contracts/src/" + name + ".vk",
    Buffer.from(
      one(vk.vk_alpha_1) +
        two(vk.vk_beta_2) +
        two(vk.vk_gamma_2) +
        two(vk.vk_delta_2) +
        vk.IC.map(one).join(""),
      "hex",
    ),
  );
}
