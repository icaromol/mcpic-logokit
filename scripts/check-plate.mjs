// Gate for plates (labels) behind content. Run after `pnpm build`: node scripts/check-plate.mjs <stage>
// Real logos come from LOGOKIT_CORPUS (default .ralph-input, not versioned): see CONTRIBUTING.md.
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { tools } from "../dist/mcp.js";

const stage = process.argv[2];
if (!["cut", "all", "labels", "letters", "broken", "params"].includes(stage))
  throw new Error("stage: cut, all, labels, letters, broken or params");
const tool = tools.find((t) => t.name === "logokit");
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

// Pixel at a picture position. `box` is what the variant draws, in picture coordinates: it is located from the
// painted pixels, so padding and trace units do not matter.
async function read(name, scheme, box) {
  const image = await loadImage(
    readFileSync(join(out, name, "icon", `${name}-icon-${scheme}.png`)),
  );
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  let [x0, y0, x1, y1, painted] = [image.width, image.height, 0, 0, 0];
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 128) continue;
    const x = (i >> 2) % image.width;
    const y = Math.floor((i >> 2) / image.width);
    [x0, y0, x1, y1, painted] = [
      Math.min(x0, x),
      Math.min(y0, y),
      Math.max(x1, x + 1),
      Math.max(y1, y + 1),
      painted + 1,
    ];
  }
  const at = ([x, y]) => [
    ...context.getImageData(
      Math.floor(x0 + ((x - box[0]) / box[2]) * (x1 - x0)),
      Math.floor(y0 + ((y - box[0]) / box[2]) * (y1 - y0)),
      1,
      1,
    ).data,
  ];
  return { at, filled: painted / ((x1 - x0) * (y1 - y0)) };
}
const LABEL = [10, 10, 80];
const LETTER = [30, 30, 40];

const run = async (name, icon) => {
  const result = await tool.run({ icon_path: icon, output_dir: out, name });
  if (result.isError) report(`${name} runs`, false, result.content[0].text);
  return !result.isError;
};

for (const [name, body] of Object.entries(cases)) {
  if (!(await run(name, svg(name, body)))) continue;
  for (const scheme of ["white", "black"]) {
    const plate = await read(name, scheme, LABEL);
    const a = Object.fromEntries(
      Object.entries(POINTS).map(([k, p]) => [k, plate.at(p)[3]]),
    );
    report(
      `${name} ${scheme}: label stays, letter is cut out`,
      a.label === 255 && a.letter === 0 && a.counter === 255,
      JSON.stringify(a),
    );
    if (stage === "cut") continue;
    if (
      !existsSync(join(out, name, "icon", `${name}-icon-${scheme}-noplate.png`))
    ) {
      report(`${name} ${scheme}-noplate exists`, false);
      continue;
    }
    const bare = await read(name, `${scheme}-noplate`, LETTER);
    const [letter, counter] = [
      bare.at(POINTS.letter)[3],
      bare.at(POINTS.counter)[3],
    ];
    // Only the frame-shaped letter is left: it fills 3/4 of its box.
    report(
      `${name} ${scheme}-noplate: label gone, letter stays`,
      letter === 255 && counter === 0 && Math.abs(bare.filled - 0.75) < 0.03,
      JSON.stringify({ letter, counter, filled: bare.filled.toFixed(2) }),
    );
  }
  // White content inside a label keeps its colour on a light page.
  const light = (await read(name, "color-light", LABEL)).at(POINTS.letter);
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

// Without a corpus its checks are listed as skipped; a corpus that was asked for must be complete.
const asked = process.env.LOGOKIT_CORPUS;
const corpus = resolve(asked || ".ralph-input");
const skipped = new Set();
const corpusFile = (file) => {
  const path = join(corpus, file);
  // Only ENOENT means a missing file: ENOTDIR, EACCES and the like are thrown.
  try {
    statSync(path);
    return path;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (asked) report(`corpus file ${file}`, false, `missing in ${corpus}`);
  else if (!skipped.has(file)) {
    skipped.add(file);
    console.log(`SKIP ${file}: missing in ${corpus}`);
  }
};

const examen = corpusFile("examen.png");
const started = Date.now();
if (examen && (await run("examen", examen))) {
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

if (["labels", "letters", "broken", "params"].includes(stage)) {
  // Real logos: a label is a simple solid shape of relevant size. Letters, mascots, arcs and dots are not.
  const labels = [
    "coca-cola.png",
    "examen.png",
    "aws-athena.svg",
    "aws-config.svg",
    "google-calendar.svg",
    "jetbrains.svg",
    "teamcity.svg",
    "pandacss.svg",
  ];
  const others = [
    "kapiert.png",
    "pharmnet.png",
    "fox.jpg",
    "mascot.jpg",
    "myvimu.png",
    "spa.png",
    "cloudstack.svg",
    "octodns.svg",
    "qwik.svg",
    "breezecourier.png",
  ];
  for (const file of [...labels, ...others]) {
    const name = `r-${file.replace(".", "-")}`;
    const input = corpusFile(file);
    if (!input || !(await run(name, input))) continue;
    const want = labels.includes(file);
    const got = files(name).length > 0;
    report(`${file}: ${want ? "has a label" : "has no label"}`, got === want);
  }
}

if (["letters", "broken", "params"].includes(stage)) {
  // One path, two white letters: one on the page, one in a hole of a green label.
  const body =
    path(rect(50, 10, 40, 80) + rect(60, 40, 20, 20), "#54672d") +
    path(rect(10, 40, 20, 20) + rect(60, 40, 20, 20), "#ffffff");
  if (await run("letters", svg("letters", body))) {
    const light = await read("letters", "color-light", [10, 10, 80]);
    const [onPage, onLabel] = [light.at([20, 50]), light.at([70, 50])];
    report(
      "color-light: the letter on the page is darkened",
      onPage[0] < 80 && onPage[3] === 255,
      onPage.join(),
    );
    report(
      "color-light: the letter on the label stays white",
      onLabel.join() === "255,255,255,255",
      onLabel.join(),
    );
  }
  if (examen) {
    const image = await loadImage(
      readFileSync(
        join(out, "r-examen-png", "icon", "r-examen-png-icon-color-light.png"),
      ),
    );
    const canvas = createCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let white = 0;
    for (let i = 0; i < data.length; i += 4)
      if (
        data[i] > 225 &&
        data[i + 1] > 225 &&
        data[i + 2] > 225 &&
        data[i + 3] === 255
      )
        white++;
    report(
      "examen color-light: .ME stays white on the label",
      white > 2000,
      `${white} px`,
    );
  }
}

if (stage === "broken" || stage === "params") {
  // Shaded raster labels whose content cannot be separated: better no noplate files than broken ones.
  for (const file of [
    "gameru.png",
    "huggies.png",
    "spacial.png",
    "storebot.png",
    "codearsenal.png",
  ]) {
    const name = `b-${file.replace(".", "-")}`;
    const input = corpusFile(file);
    if (input && (await run(name, input)))
      report(
        `${file}: no broken noplate files`,
        files(name).length === 0,
        `${files(name).length}`,
      );
  }
  const vonzipper = corpusFile("vonzipper.png");
  if (vonzipper && (await run("vz", vonzipper))) {
    const image = await loadImage(
      readFileSync(join(out, "vz", "icon", "vz-icon-color-light.png")),
    );
    const canvas = createCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, image.width, image.height);
    let [solid, readable] = [0, 0];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 200) continue;
      solid++;
      if (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2] < 140)
        readable++;
    }
    report(
      "vonzipper color-light is readable on white",
      readable > solid * 0.5,
      `${Math.round((100 * readable) / solid)}% dark`,
    );
  }
}

if (stage === "params") {
  const schema = tool.inputSchema.properties;
  report(
    "the schema declares both booleans",
    schema.without_label?.type === "boolean" &&
      schema.per_letter_colors?.type === "boolean",
  );
  const call = (name, extra) =>
    tool.run({
      icon_path: join(out, "letters.svg"),
      output_dir: out,
      name,
      ...extra,
    });
  const off = await call("nolabel", { without_label: false });
  report(
    "without_label false: no noplate files",
    !off.isError && files("nolabel").length === 0,
    off.isError ? off.content[0].text : "",
  );
  const whole = await call("whole", { per_letter_colors: false });
  if (whole.isError)
    report("per_letter_colors false runs", false, whole.content[0].text);
  else {
    const light = await read("whole", "color-light", [10, 10, 80]);
    report(
      "per_letter_colors false: one path, one colour",
      light.at([20, 50]).join() === light.at([70, 50]).join(),
      `${light.at([20, 50])} / ${light.at([70, 50])}`,
    );
  }
  const bad = await call("badtype", { without_label: "no" });
  report("a non-boolean is refused", bad.isError === true);
}

rmSync(out, { recursive: true, force: true });
const note = skipped.size ? `, ${skipped.size} corpus file(s) SKIPPED` : "";
console.log(`check-plate ${stage}: ${failures} failure(s)${note}`);
process.exit(failures ? 1 : 0);
