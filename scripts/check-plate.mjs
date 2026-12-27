// Gate for plates (labels) behind content. Run after `pnpm build`: node scripts/check-plate.mjs regions|cut|all
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { tools } from "../dist/mcp.js";

const stage = process.argv[2];
if (!["cut", "all"].includes(stage)) throw new Error("stage: cut or all");
const tool = tools.find((t) => t.name === "logokit_export");
const out = mkdtempSync(join(tmpdir(), "plate-"));
let failures = 0;
const report = (label, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok" : "FAIL"} ${label} ${detail}`.trim());
};

const svg = (name, body) => {
  const path = join(out, `${name}.svg`);
  writeFileSync(
    path,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`,
  );
  return path;
};
const rect = (x, y, w, h) => `M${x} ${y}h${w}v${h}h${-w}Z`;
const path = (d, fill) => `<path fill="${fill}" fill-rule="evenodd" d="${d}"/>`;

// The same picture three ways: a green label (10..90) with a white frame-shaped letter (30..70, counter 40..60).
const cases = {
  stacked:
    path(rect(10, 10, 80, 80), "#54672d") +
    path(rect(30, 30, 40, 40), "#ffffff") +
    path(rect(40, 40, 20, 20), "#54672d"),
  // What the tracer emits: the label has a hole and the letter fills it.
  tiled:
    path(rect(10, 10, 80, 80) + rect(30, 30, 40, 40), "#54672d") +
    path(rect(30, 30, 40, 40) + rect(40, 40, 20, 20), "#ffffff") +
    path(rect(40, 40, 20, 20), "#54672d"),
  // A label split into two close shades, as quantised raster input gives.
  shaded:
    path(rect(10, 10, 80, 40) + rect(30, 30, 40, 20), "#54672d") +
    path(rect(10, 50, 80, 40) + rect(30, 50, 40, 20), "#62763a") +
    path(rect(30, 30, 40, 40) + rect(40, 40, 20, 20), "#ffffff") +
    path(rect(40, 40, 20, 10), "#54672d") +
    path(rect(40, 50, 20, 10), "#62763a"),
};
// Positions in picture coordinates.
const POINTS = { label: [20, 20], letter: [35, 50], counter: [50, 45] };

async function alpha(name, scheme, [x, y]) {
  const file = join(out, name, "icon", `${name}-icon-${scheme}`);
  const image = await loadImage(readFileSync(`${file}.png`));
  const [vx, vy, vw, vh] = /viewBox="([^"]*)"/
    .exec(readFileSync(`${file}.svg`, "utf8"))[1]
    .split(" ")
    .map(Number);
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  // The icon layout centres the painted box (10..90) on the canvas.
  const pad = (vw - 80) / 2;
  const px = Math.floor(((x - 10 + pad - vx) / vw) * image.width);
  const py = Math.floor(((y - 10 + pad - vy) / vh) * image.height);
  return [...context.getImageData(px, py, 1, 1).data];
}

const run = async (name, icon) => {
  const result = await tool.run({ icon_path: icon, output_dir: out, name });
  if (result.isError) report(`${name} runs`, false, result.content[0].text);
  return !result.isError;
};

for (const [name, body] of Object.entries(cases)) {
  if (!(await run(name, svg(name, body)))) continue;
  for (const scheme of ["white", "black"]) {
    const a = {};
    for (const [k, p] of Object.entries(POINTS))
      a[k] = (await alpha(name, scheme, p))[3];
    report(
      `${name} ${scheme}: label stays, letter is cut out`,
      a.label === 255 && a.letter === 0 && a.counter === 255,
      JSON.stringify(a),
    );
    if (stage !== "all") continue;
    const file = join(out, name, "icon", `${name}-icon-${scheme}-noplate.png`);
    if (!existsSync(file)) {
      report(`${name} ${scheme}-noplate exists`, false);
      continue;
    }
    const b = {};
    for (const [k, p] of Object.entries(POINTS))
      b[k] = (await alpha(name, `${scheme}-noplate`, p))[3];
    report(
      `${name} ${scheme}-noplate: label gone, letter stays`,
      b.label === 0 && b.letter === 255 && b.counter === 0,
      JSON.stringify(b),
    );
  }
  // White content inside a label keeps its colour on a light page.
  const light = await alpha(name, "color-light", POINTS.letter);
  report(
    `${name} color-light: the letter stays white`,
    light.join() === "255,255,255,255",
    light.join(),
  );
}

const files = (name) =>
  readdirSync(join(out, name), { recursive: true }).filter((f) =>
    f.includes("noplate"),
  );
for (const [name, body] of Object.entries({
  plain: path(rect(10, 10, 80, 80), "#54672d"),
  // A ring: the hole is transparent, so nothing sits on a plate.
  ring: path(rect(10, 10, 80, 80) + rect(30, 30, 40, 40), "#54672d"),
  // A tiny highlight is not content.
  speck:
    path(rect(10, 10, 80, 80), "#54672d") + path(rect(45, 45, 4, 4), "#ffffff"),
})) {
  if (await run(name, svg(name, body)))
    report(
      `${name}: no noplate files`,
      files(name).length === 0,
      `${files(name).length}`,
    );
}

const examen = resolve(".ralph-input", "examen.png");
if (!existsSync(examen)) throw new Error(".ralph-input/examen.png is missing");
const started = Date.now();
if (await run("examen", examen)) {
  report("examen under 30 s", Date.now() - started < 30_000);
  const image = await loadImage(
    readFileSync(join(out, "examen", "icon", "examen-icon-white.png")),
  );
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  // Transparent pixels closed in on all four sides: the text cut out of the label.
  let enclosed = 0;
  const { width: w, height: h } = image;
  const seen = new Uint8Array(w * h);
  const queue = [];
  const push = (p) => {
    if (!seen[p] && data[p * 4 + 3] < 128) {
      seen[p] = 1;
      queue.push(p);
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (queue.length) {
    const p = queue.pop();
    if (p % w) push(p - 1);
    if (p % w < w - 1) push(p + 1);
    if (p >= w) push(p - w);
    if (p < w * (h - 1)) push(p + w);
  }
  for (let p = 0; p < w * h; p++)
    if (data[p * 4 + 3] < 128 && !seen[p]) enclosed++;
  report(
    "examen white: text is cut out of the label",
    enclosed > 2000,
    `${enclosed} enclosed px`,
  );
  if (stage === "all")
    report("examen has noplate files", files("examen").length > 0);
}

rmSync(out, { recursive: true, force: true });
console.log(`check-plate ${stage}: ${failures} failure(s)`);
process.exit(failures ? 1 : 0);
