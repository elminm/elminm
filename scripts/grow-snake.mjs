// Makes the snake from Platane/snk grow: what it eats is added to its tail in the cells' colour, so light days add pale
// segments and busy days bright ones. snk always draws a 4-cell snake, so this rewrites its SVG: each new segment
// replays the head's path a few steps behind it and appears when its cells are eaten. snk plans its route for a short
// snake, so a very long one would coil over itself; past MAX_BODY segments, each segment stands for several cells.
// Usage: node scripts/grow-snake.mjs <light|dark> <file.svg>   (rewritten in place; left as is if snk's format changed)
import { readFileSync, renameSync, writeFileSync } from "node:fs";

const [mode, file] = process.argv.slice(2);
if (!["light", "dark"].includes(mode) || !file) throw new Error("usage: grow-snake.mjs <light|dark> <file.svg>");

// snk moves the snake one cell every 100 ms (generate-snake-animation/outputsOptions.ts)
const STEP_MS = 100;
const MAX_BODY = 26;
// the head in the palette's own green instead of snk's purple; on dark, the body takes GitHub's own contribution greens,
// a step brighter than snk's, whose palest one would vanish against the page
const HEAD = { light: "#1a7f37", dark: "#56d364" }[mode];
const BODY = mode === "dark" ? { c1: "#0e4429", c2: "#006d32", c3: "#26a641", c4: "#39d353" } : null;

const svg = readFileSync(file, "utf8");

function grow(svg) {
  const duration = Number(svg.match(/\.s\{[^}]*?(\d+)ms/)?.[1]);
  if (!duration || !svg.includes("@keyframes s0{") || svg.includes("@keyframes g0{")) return null;

  // cells the snake eats, in the order it eats them: "@keyframes c7{72.35%{fill:var(--c2)}…" is eaten at 72.35%
  const eaten = [...svg.matchAll(/@keyframes c\w+\{([\d.]+)%\{fill:var\(--(c[1-4])\)\}/g)]
    .map((m) => ({ at: Number(m[1]), color: m[2] }))
    .sort((a, b) => a.at - b.at);
  if (!eaten.length) return null;
  const per = Math.ceil(eaten.length / MAX_BODY);
  const segments = Array.from({ length: Math.ceil(eaten.length / per) }, (_, j) => {
    const group = eaten.slice(j * per, j * per + per);
    const level = Math.round(group.reduce((s, c) => s + Number(c.color[1]), 0) / group.length);
    return { at: group[group.length - 1].at, color: `c${level}` };
  });
  // the last head keyframe before snk slides the snake back to its start: the body fades out there
  const end = Math.max(...[...svg.match(/@keyframes s0\{([^@]*)/)[1].matchAll(/([\d.]+)%/g)].map((m) => Number(m[1])).filter((n) => n < 99));

  const base = 4;
  const total = base + segments.length;
  // a touching, narrowing body, wider than the grid's cells so it never reads as part of the graph
  const size = (i) => (i === 0 ? 16 : 15.5 - (4.5 * (i - 1)) / Math.max(1, total - 2));
  const rect = (i, cls) => {
    const s = size(i);
    const o = ((16 - s) / 2).toFixed(2);
    const r = (s * 0.38).toFixed(1);
    return `<rect class="${cls}" x="${o}" y="${o}" width="${s.toFixed(1)}" height="${s.toFixed(1)}" rx="${r}" ry="${r}"/>`;
  };

  const pct = (n) => `${Number(n.toFixed(3))}%`;
  const styles = segments.map(({ at, color }, j) => {
    const i = base + j;
    return `@keyframes g${j}{0%,${pct(at)}{opacity:0}${pct(at + 0.01)},${pct(end)}{opacity:1}${pct(Math.min(99.7, end + 1.5))},100%{opacity:0}}` +
      `.g.g${j}{fill:${BODY?.[color] ?? `var(--${color})`};animation:s0 ${duration}ms linear ${i * STEP_MS}ms infinite backwards,g${j} ${duration}ms linear infinite}`;
  });

  const snake = svg.match(/<rect class="s s0"[\s\S]*?(?=<\/svg>)/)?.[0];
  if (!snake) return null;
  // tail first, so the head is painted on top wherever the body crosses itself
  const body = segments.map((_, j) => rect(base + j, `g g${j}`)).reverse().join("");
  const head = Array.from({ length: base }, (_, i) => rect(i, `s s${i}`)).reverse().join("");

  return svg
    .replace(/--cs:[^;}]+/g, `--cs:${HEAD}`)
    .replace("</style>", `.s,.g{shape-rendering:geometricPrecision}.g{opacity:0}${styles.join("")}</style>`)
    .replace(snake, body + head);
}

const out = grow(svg);
if (!out) {
  console.warn(`grow-snake: ${file} is not in the expected snk format; left unchanged`);
} else {
  // snk's container leaves the file owned by root; replacing it in the runner's own directory still works
  writeFileSync(`${file}.tmp`, out);
  renameSync(`${file}.tmp`, file);
  console.log(`grow-snake: ${file} grows to ${out.match(/class="g g/g).length + 4} segments`);
}
