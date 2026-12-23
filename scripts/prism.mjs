// Render Option's folded glass motif from a continuous curve and a set of flutes.
// This is static artwork. No market data or browser rendering loop is involved.
import sharp from "sharp";

const w = 2400,
  h = 800;
const pixels = Buffer.alloc(w * h * 4);
const sat = (x) => Math.max(0, Math.min(1, x));
const bell = (x, s) => Math.exp(-(x * x) / (s * s));

let seed = 83;
function rand() {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 4294967296;
}
function surface(x) {
  return (
    24 +
    192 * bell(x - 18, 174) +
    25 * bell(x - 285, 208) +
    221 * bell(x - 1264, 204) +
    53 * bell(x - 1070, 265) -
    12 * bell(x - 545, 138)
  );
}
for (let px = 0; px < w; px++) {
  const x = (px + 0.5) / 2;
  const r = x > 590;
  const side = r ? 1200 - x : x;
  const phase = side / 19.5 + 0.000035 * side * side + 0.22;
  const u = phase - Math.floor(phase);
  const left = u - 0.5;
  const theta = left * Math.PI;
  const edge = bell(u - 0.96, 0.022) + 0.45 * bell(u - 0.04, 0.03);
  const shade =
    0.57 +
    0.39 * Math.cos(theta + 1.02) +
    0.16 * bell(u - 0.8, 0.08) +
    0.36 * edge;
  const bend = 13 * Math.sin(theta) + 4 * Math.cos(theta * 2);
  const base = surface(x);
  const crest =
    surface(x + (r ? 1 : -1) * (bend - 5 * left)) + 4 * Math.sin(theta - 0.6);
  const strength = 1 - 0.57 * bell(x - 552, 175);
  const violet = 0.9 * bell(x - 72, 140) + 0.86 * bell(x - 1060, 113);
  const blue = bell(x - 1196, 80) + 0.65 * bell(x - 280, 140);
  for (let py = 0; py < h; py++) {
    const y = (h - py - 0.5) / 2;
    const t = crest - y;
    const distance = t / (crest + 6);
    const intensity = shade * strength;
    const haze = bell(y - base, 67) * 0.38 + bell(y - base, 132) * 0.14;
    const face = sat(1.5 + t * 1.5);
    const spark = bell(t, 0.74) * (0.52 + 0.48 * shade) + 0.34 * bell(t, 3);
    const reflection = bell(
      distance - 0.18 + 0.4 * Math.sin(0.006 * x + 2.2) + left * 0.28,
      0.2,
    );
    const glow = bell(t, 18 + crest * 0.072);
    const caustic = bell(
      distance - 0.38 - 0.26 * Math.cos(0.018 * x) + left * 0.27,
      0.19,
    );
    const light =
      0.08 + glow * 0.73 + reflection * 0.56 + caustic * 0.18 + edge * 0.27;
    const inside = face * intensity;
    const baseLight = haze * (0.76 + 0.3 * shade);
    const highlight =
      inside * (spark + reflection * 0.56 + caustic * 0.18) + glow * 0.12;
    const waves = light * inside;
    const f = (rand() + rand() - 1) * 7;
    const rgb = [
      (44 + violet * 94) * waves +
        (54 + 80 * violet) * baseLight +
        highlight * 188,
      (88 + blue * 80) * waves + (65 + 40 * blue) * baseLight + highlight * 156,
      (250 - blue * 38) * waves + 227 * baseLight + highlight * 88,
    ];
    const o = (py * w + px) * 4;
    for (let c = 0; c < 3; c++)
      pixels[o + c] = Math.min(255, Math.max(0, rgb[c] + f + 2));
    pixels[o + 3] = Math.round(
      255 * sat(face + baseLight * 3.5 + glow * 0.43) * sat((390 - y) / 67),
    );
  }
}
await sharp(pixels, { raw: { width: w, height: h, channels: 4 } })
  .webp({ quality: 85, alphaQuality: 86 })
  .toFile("public/prism.webp");
