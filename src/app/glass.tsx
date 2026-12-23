"use client";

import { memo, useEffect, useRef, useCallback } from "react";

// All three pieces share an orthographic projection. Draw the faces separately
// so the reflected light can travel behind the polished edges.
const top =
  "M-74 -4 L-9 -38 Q0 -42.8 9 -38 L74 -4 Q82 0 74 4 L9 38 Q0 42.8 -9 38 L-74 4 Q-82 0 -74 -4Z";
const side =
  "M-78 0 Q-78 2 -74 4 L-9 38 Q0 42.8 9 38 L74 4 Q78 2 78 0 V35 Q78 37 74 39 L9 73 Q0 77.8 -9 73 L-74 39 Q-78 37 -78 35Z";
const edge = "M-78 0 Q-78 2 -74 4 L-9 38 Q0 42.8 9 38 L74 4 Q78 2 78 0";
const tones = ["var(--lilac)", "var(--accent)", "var(--ice)"];

export const GlassSteps = memo(function GlassSteps() {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const element = ref.current!;
    const observer = new IntersectionObserver(([entry]) => {
      element.toggleAttribute("data-visible", entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <svg
      ref={ref}
      className="stepsArt"
      aria-hidden="true"
      viewBox="0 0 396 226"
      fill="none"
    >
      <defs>
        {tones.map((tone, i) => (
          <g key={tone}>
            <linearGradient
              id={"facet" + i}
              color={tone}
              x1="0"
              y1="1"
              x2=".8"
              y2="0"
            >
              <stop stopColor="currentColor" stopOpacity=".7" />
              <stop offset=".38" stopColor="currentColor" stopOpacity=".32" />
              <stop offset=".65" stopColor="currentColor" stopOpacity=".47" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".87" />
            </linearGradient>
            <linearGradient id={"cut" + i} color={tone} x2="1" y2="0">
              <stop stopColor="currentColor" stopOpacity=".8" />
              <stop offset=".035" stopColor="currentColor" stopOpacity=".29" />
              <stop offset=".20" stopColor="currentColor" stopOpacity=".07" />
              <stop offset=".45" stopColor="currentColor" stopOpacity=".52" />
              <stop offset=".49" stopColor="currentColor" stopOpacity=".85" />
              <stop offset=".515" stopColor="currentColor" stopOpacity=".30" />
              <stop offset=".68" stopColor="currentColor" stopOpacity=".08" />
              <stop offset=".96" stopColor="currentColor" stopOpacity=".46" />
              <stop offset="1" stopColor="currentColor" stopOpacity=".86" />
            </linearGradient>
          </g>
        ))}
        <linearGradient id="specular" x1="0" y1=".3" x2="1" y2=".7">
          <stop stopColor="white" stopOpacity=".02" />
          <stop offset=".27" stopColor="white" stopOpacity=".07" />
          <stop offset=".32" stopColor="white" stopOpacity=".32" />
          <stop offset=".62" stopColor="white" stopOpacity="0" />
          <stop offset="1" stopColor="white" stopOpacity=".24" />
        </linearGradient>
        <linearGradient id="shine">
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".36" stopColor="white" stopOpacity=".14" />
          <stop offset=".54" stopColor="white" stopOpacity=".62" />
          <stop offset=".58" stopColor="white" stopOpacity=".15" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <pattern id="flute" patternUnits="userSpaceOnUse" width="5" height="5">
          <rect width="1.4" height="5" fill="white" opacity=".15" />
          <rect x="1.4" width="1" height="5" fill="#121129" opacity=".24" />
        </pattern>
        <clipPath id="stepLens">
          <path d={top} />
          <path d={side} />
        </clipPath>
      </defs>
      {tones.map((tone, i) => (
        <g key={tone} transform={`translate(${88 + 110 * i} ${131 - 38 * i})`}>
          <g className="block">
            <g color={tone}>
              <path d={side} fill="var(--surface)" />
              <path d={side} fill="currentColor" opacity=".09" />
              <path d={side} fill={`url(#cut${i})`} stroke="currentColor" />
              <path d={side} fill="url(#flute)" />
              <path
                d={edge}
                transform="translate(0 31)"
                stroke="currentColor"
                strokeWidth="5"
                opacity=".24"
              />
              <path
                d={edge}
                transform="translate(0 31)"
                stroke="currentColor"
                opacity=".92"
              />
              <path
                d={edge}
                transform="translate(0 5)"
                stroke="currentColor"
                opacity=".62"
              />
              <path d="M0 40V75" stroke="white" opacity=".72" />
              <path d={top} fill="var(--surface)" />
              <path
                d={top}
                fill={`url(#facet${i})`}
                stroke="currentColor"
                strokeWidth="1.9"
              />
              <path
                d={top}
                transform="scale(.88)"
                stroke="currentColor"
                opacity=".85"
              />
              <path d={top} fill="url(#specular)" />
              <path d={edge} stroke="white" strokeWidth="1.2" opacity=".85" />
              <g clipPath="url(#stepLens)">
                <path
                  className="glint"
                  d="M-20 -50H66L14 84H-72Z"
                  fill="url(#shine)"
                />
              </g>
            </g>
          </g>
        </g>
      ))}
    </svg>
  );
});

type Frame = {
  time: number;
  cursor: number;
  energy: number;
  scroll: number;
  light: boolean;
};
type Painter = (ctx: CanvasRenderingContext2D, frame: Frame) => void;

// Each drawing owns its clock. No React state updates are needed per frame.
function useDrawing(paint: Painter, width: number, height: number) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const context = canvas.getContext("2d");
    if (!context) return;
    const ctx = context;
    const root = document.documentElement;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const target =
      (canvas.closest(".prism") as HTMLElement) || canvas.parentElement!;
    let visible = false,
      id = 0,
      last = 0,
      time = 0;
    let x = 0.5,
      requestedX = 0.5,
      energy = 0,
      hover = 0,
      scroll = 0;
    let light = false,
      running = false;
    function resize() {
      const box = canvas.getBoundingClientRect();
      const ratio = Math.min(
        Math.max(window.devicePixelRatio, width < 400 ? 2 : 1),
        2,
      );
      canvas.width = Math.max(1, Math.round(box.width * ratio));
      canvas.height = Math.max(1, Math.round(box.height * ratio));
      ctx.setTransform(
        canvas.width / width,
        0,
        0,
        canvas.height / height,
        0,
        0,
      );
      draw();
    }
    function draw() {
      if (!visible || document.hidden) return;
      ctx.clearRect(0, 0, width, height);
      paint(ctx, { time, cursor: x, energy, scroll, light });
    }
    function tick(now: number) {
      id = requestAnimationFrame(tick);
      if (now - last < 1000 / 60 - 1) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += dt;
      const ease = 1 - Math.exp(-dt * 8);
      x += (requestedX - x) * ease;
      energy += (hover - energy) * ease;
      scroll += (Math.min(1, window.scrollY / innerHeight) - scroll) * ease;
      draw();
    }
    function update() {
      cancelAnimationFrame(id);
      light = root.dataset.theme === "light";
      running = !reduce.matches && root.dataset.motion !== "paused";
      if (!visible || document.hidden) return;
      draw();
      if (running) {
        last = performance.now();
        id = requestAnimationFrame(tick);
      }
    }
    function move(event: PointerEvent) {
      if (!running || event.pointerType === "touch") return;
      const box = canvas.getBoundingClientRect();
      requestedX = (event.clientX - box.left) / box.width;
      hover = requestedX >= 0 && requestedX <= 1 ? 1 : 0;
    }
    const leave = () => {
      hover = 0;
    };
    const view = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    const appearance = new MutationObserver(update);
    const size = new ResizeObserver(resize);
    view.observe(canvas);
    size.observe(canvas);
    appearance.observe(root, {
      attributes: true,
      attributeFilter: ["data-theme", "data-motion"],
    });
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerleave", leave);
    document.addEventListener("visibilitychange", update);
    reduce.addEventListener("change", update);
    return () => {
      cancelAnimationFrame(id);
      view.disconnect();
      appearance.disconnect();
      size.disconnect();
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerleave", leave);
      document.removeEventListener("visibilitychange", update);
      reduce.removeEventListener("change", update);
    };
  }, [paint, width, height]);
  return ref;
}

const pi = Math.PI;
// A ribbon follows a lemniscate. The width of its projection changes as
// the cross-section rolls, and the near half occludes the far half.
function weave(
  ctx: CanvasRenderingContext2D,
  { time, cursor, energy, light }: Frame,
) {
  const phase = time * 0.94 + energy * (cursor - 0.5) * 2;
  const ink = ctx.createLinearGradient(14, 0, 382, 0);
  const colors = light
    ? ["#8638cb", "#5552c8", "#315ccc", "#2279cd", "#00839b"]
    : ["#d497ff", "#b2a0ff", "#8d9bff", "#78c6ff", "#81f4ff"];
  colors.forEach((c, i) => ink.addColorStop(i / 4, c));
  const count = 144;
  const band = Array.from({ length: 2 * count }, (_, i) => {
    const a = (i / count - 0.5) * pi;
    // Offset each strand along the normal of the moving centerline.
    const roll = a * 3 + phase;
    const dx = 150 * Math.cos(a),
      dy = -114 * Math.cos(2 * a) + 6 * Math.cos(roll);
    const radius =
      (22 + 7 * Math.cos(a * 3 - phase) + 1.8 * Math.sin(2 * a + phase * 0.8)) /
      Math.hypot(dx, dy);
    return {
      x: 198 + 150 * Math.sin(a),
      y: 98 - 57 * Math.sin(2 * a) + 2 * Math.sin(roll),
      nx: -dy * radius,
      ny: dx * radius,
    };
  });
  // Stroke complete contours so the turns have no end caps. Paint the
  // front once more only at the crossing, hiding the strands underneath.
  for (const front of [false, true]) {
    const span = front ? count : band.length;
    const path = new Path2D();
    const strip = (line: Path2D, side: number, reverse = false) => {
      for (let j = 0; j <= span; j++) {
        const { x, y, nx, ny } = band[(reverse ? span - j : j) % band.length];
        line.lineTo(x + nx * side, y + ny * side);
      }
    };
    strip(path, -1);
    strip(path, 1, true);
    path.closePath();
    ctx.save();
    if (front) {
      const { a } = ctx.getTransform();
      const left = Math.round(108 * a) / a;
      ctx.beginPath();
      ctx.rect(left, 0, 396 - 2 * left, 196);
      ctx.clip();
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "#000";
      ctx.fill(path);
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.1;
    ctx.fill(path);
    for (let i = 0; i <= 16; i++) {
      const line = new Path2D();
      const s = i / 8 - 1;
      strip(line, s);
      if (!front) line.closePath();
      ctx.lineWidth = i === 0 || i === 16 ? 1.7 : 1.1;
      ctx.strokeStyle = ink;
      ctx.globalAlpha = 0.82 + 0.18 * Math.cos(s * 4 + time * 1.5);
      ctx.stroke(line);
    }
    ctx.restore();
  }
  // A point of light follows the moving weave, without tinting the page behind it.
  const a = time * 1.16;
  const x = 198 + 150 * Math.sin(a),
    y = 98 - 57 * Math.sin(2 * a);
  const glow = ctx.createRadialGradient(x, y, 2, x, y, 64);
  glow.addColorStop(0, light ? "#382a89" : "#f4ffff");
  glow.addColorStop(1, light ? "#382a8900" : "#f4ffff00");
  ctx.globalCompositeOperation = "source-atop";
  ctx.fillStyle = glow;
  ctx.fillRect(x - 65, y - 65, 130, 130);
  ctx.globalCompositeOperation = "source-over";
}
export const PrivacyLoop = memo(function PrivacyLoop() {
  const ref = useDrawing(weave, 396, 196);
  return (
    <canvas
      className="privacyArt"
      ref={ref}
      width={396}
      height={196}
      aria-hidden="true"
    />
  );
});

// Boundaries of the individual glass flutes in scripts/prism.mjs, in source pixels.
const breaks = [0, 1180, 2400];
for (let i = 1; ; i++) {
  const offset = Math.round(
    (Math.sqrt((1 / 19.5) ** 2 + 4 * 0.000035 * (i - 0.22)) - 1 / 19.5) /
      0.000035,
  );
  if (offset >= 1220) break;
  if (offset < 1180) breaks.push(offset);
  if (2400 - offset > 1180) breaks.push(2400 - offset);
}
breaks.sort((a, b) => a - b);

// The pre-rendered material is sampled one flute at a time. Snap the seams
// to device pixels so that no hairline cracks appear on a fractional DPR.
function playPrism(
  image: HTMLImageElement,
  ctx: CanvasRenderingContext2D,
  { time, cursor, energy, scroll }: Frame,
) {
  const { width: w, height: h } = ctx.canvas;
  ctx.save();
  ctx.resetTransform();
  const wave = time * 1.25 + scroll * 4;
  const beam =
    (0.5 - 0.5 * Math.cos(time * 0.77)) * (1 - energy) + cursor * energy;
  for (let i = 1; i < breaks.length; i++) {
    const a = breaks[i - 1],
      b = breaks[i];
    const x = (a + b) / 4800;
    const l = Math.round((w * a) / 2400),
      r = Math.round((w * b) / 2400);
    const pointer = energy * Math.exp(-(((x - cursor) * 8) ** 2));
    const crest =
      0.09 * Math.sin(x * 10 - wave) + 0.048 * Math.sin(16 * x + wave * 0.83);
    const elevation = (crest + 0.19 * pointer) * (1 + Math.sin(x * pi) ** 4);
    const height = h * (1 + elevation);
    ctx.drawImage(image, a, 0, b - a, 800, l, h - height, r - l, height);
  }
  const flare = ctx.createLinearGradient(0, 0, w, 0);
  const strength = 0.19 + energy * 0.21;
  flare.addColorStop(Math.max(0, beam - 0.13), "rgba(175,203,255,0)");
  flare.addColorStop(beam, `rgba(197,237,255,${strength})`);
  flare.addColorStop(Math.min(1, beam + 0.13), "rgba(168,188,255,0)");
  ctx.globalCompositeOperation = "source-atop";
  ctx.fillStyle = flare;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}
export const Prism = memo(function Prism() {
  const image = useRef<HTMLImageElement>(null);
  const paint = useCallback<Painter>((ctx, frame) => {
    const source = image.current;
    if (source?.complete && source.naturalWidth) {
      playPrism(source, ctx, frame);
      if (!ctx.canvas.dataset.ready) ctx.canvas.dataset.ready = "true";
    }
  }, []);
  const ref = useDrawing(paint, 1200, 400);
  return (
    <div className="prismArt" aria-hidden="true">
      <canvas ref={ref} width={1200} height={400} />
      <img src="/prism.webp" ref={image} width={2400} height={800} alt="" />
    </div>
  );
});
