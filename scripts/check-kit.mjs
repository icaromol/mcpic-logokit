// Independent gate for a generated kit. Usage: node scripts/check-kit.mjs <dir>/<name> [--icon-only] [--gradient]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { unzipSync } from "fflate";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const DARK = "#0f1115";
const SCHEMES = [
  "color-on-dark",
  "color-dark",
  "color-light",
  "white",
  "black",
];
const root = process.argv[2];
const iconOnly = process.argv.includes("--icon-only");
const gradient = process.argv.includes("--gradient");
const name = basename(root);
const errors = [];
const fail = (file, message) => errors.push(`${file}: ${message}`);

const layouts = iconOnly
  ? ["icon"]
  : ["icon", "wordmark", "horizontal", "stacked"];
const BARE = ["white-noplate", "black-noplate"];
const EXTENSIONS = ["svg", "png", "webp", "pdf"];
const found = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(root, join(entry.parentPath, entry.name)));
// Each layout has the noplate versions or not; a lockup has them when both of its parts
// or when the other lockup already has them.
const hasBare = (layout) =>
  BARE.some((scheme) =>
    EXTENSIONS.some((ext) =>
      found.includes(`${layout}/${name}-${layout}-${scheme}.${ext}`),
    ),
  );
const lockupBare =
  (hasBare("icon") && hasBare("wordmark")) ||
  hasBare("horizontal") ||
  hasBare("stacked");
const expected = [];
for (const layout of layouts) {
  const bare =
    hasBare(layout) ||
    (lockupBare && (layout === "horizontal" || layout === "stacked"));
  for (const scheme of bare ? [...SCHEMES, ...BARE] : SCHEMES)
    for (const ext of EXTENSIONS) {
      const color = scheme.startsWith("color");
      if (ext === "pdf" && gradient && color) continue;
      expected.push(`${layout}/${name}-${layout}-${scheme}.${ext}`);
    }
}
expected.push("favicon.ico", "social-preview.png");
for (const size of [180, 192, 400, 512])
  expected.push(`icons/icon-${size}.png`);

for (const file of expected) if (!found.includes(file)) fail(file, "missing");
for (const file of found)
  if (!expected.includes(file)) fail(file, "unexpected file");

const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};

async function pixels(source, width, height) {
  const image = await loadImage(source);
  const canvas = createCanvas(width ?? image.width, height ?? image.height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return {
    width: image.width,
    height: image.height,
    data: context.getImageData(0, 0, canvas.width, canvas.height).data,
  };
}

async function renderPdf(bytes, width, height) {
  const loading = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const page = await (await loading.promise).getPage(1);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  const canvas = createCanvas(width, height);
  await page.render({
    canvas,
    canvasContext: canvas.getContext("2d"),
    viewport,
    background: "rgba(0,0,0,0)",
  }).promise;
  await loading.destroy();
  return {
    ratio: base.width / base.height,
    data: canvas.getContext("2d").getImageData(0, 0, width, height).data,
  };
}

// Premultiplied, so the colour of a fully transparent pixel does not count.
function difference(a, b) {
  let total = 0;
  let bad = 0;
  for (let i = 0; i < a.length; i += 4) {
    let worst = Math.abs(a[i + 3] - b[i + 3]);
    for (let c = 0; c < 3; c++)
      worst = Math.max(
        worst,
        Math.abs(a[i + c] * a[i + 3] - b[i + c] * b[i + 3]) / 255,
      );
    total += worst;
    if (worst > 96) bad++;
  }
  return { mean: total / (a.length / 4), bad: bad / (a.length / 4) };
}

for (const file of expected.filter((f) => found.includes(f))) {
  const bytes = readFileSync(join(root, file));
  const stem = file.replace(/\.[a-z]+$/, "");
  const scheme = [...SCHEMES, ...BARE].find((s) => stem.endsWith(`-${s}`));
  const mono = { white: "#ffffff", black: "#000000" }[
    scheme?.replace("-noplate", "")
  ];
  if (file.endsWith(".svg")) {
    const svg = bytes.toString("utf8");
    if (!/<title>[^<]+<\/title>/.test(svg)) fail(file, "no <title>");
    if (!/viewBox="/.test(svg)) fail(file, "no viewBox");
    if (/<style|\sstyle="|<text|<image/.test(svg))
      fail(file, "has style, text or image");
    const paints = [
      ...svg
        .replace(/<clipPath[\s\S]*?<\/clipPath>/g, "")
        .matchAll(/\s(?:fill|stroke|stop-color)="([^"]+)"/g),
    ]
      .map((m) => m[1].toLowerCase())
      .filter((p) => p !== "none");
    if (paints.length === 0) fail(file, "paints nothing");
    for (const paint of paints) {
      if (mono && paint !== mono) fail(file, `paint ${paint} in ${scheme}`);
    }
  } else if (file.endsWith(".webp")) {
    if (bytes.toString("latin1", 8, 16) !== "WEBPVP8L")
      fail(file, "not a lossless webp");
  } else if (file.endsWith(".png")) {
    const png = await pixels(bytes);
    const longest = Math.max(png.width, png.height);
    const size = /icon-(\d+)\.png$/.exec(file)?.[1];
    if (size && (png.width !== Number(size) || png.height !== Number(size)))
      fail(file, `is ${png.width}x${png.height}`);
    if (file === "social-preview.png") {
      if (png.width !== 1280 || png.height !== 640)
        fail(file, `is ${png.width}x${png.height}`);
      const corner = [...png.data.slice(0, 4)].join(",");
      if (corner !== "15,17,21,255") fail(file, `corner is ${corner}`);
    }
    if (!scheme) continue;
    if (longest !== 1024) fail(file, `longest side is ${longest}, not 1024`);
    const alpha = png.data[3];
    if (scheme === "color-on-dark" ? alpha !== 255 : alpha !== 0)
      fail(file, `corner alpha is ${alpha}`);
    let painted = 0;
    let wrong = 0;
    // A shape inside the logo may match the page, so only require that some of it reads.
    const against = { "color-light": "#ffffff", "color-dark": DARK }[scheme];
    let readable = 0;
    for (let i = 0; i < png.data.length; i += 4) {
      if (png.data[i + 3] < 200) continue;
      painted++;
      const hex = `#${[0, 1, 2].map((c) => png.data[i + c].toString(16).padStart(2, "0")).join("")}`;
      if (against && contrast(hex, against) >= 2.9) readable++;
      if (mono) {
        const want = mono === "#ffffff" ? 255 : 0;
        if ([0, 1, 2].some((c) => Math.abs(png.data[i + c] - want) > 8))
          wrong++;
      }
    }
    if (painted < 100) fail(file, "almost empty");
    if (against && readable < painted * 0.05)
      fail(file, `low contrast on ${against}`);
    if (wrong > painted * 0.001) fail(file, `${wrong} pixels are not ${mono}`);
  } else if (file.endsWith(".pdf")) {
    const pngFile = join(root, file.replace(/pdf$/, "png"));
    if (!existsSync(pngFile)) continue;
    const image = await loadImage(readFileSync(pngFile));
    const [w, h] = [Math.round(image.width / 2), Math.round(image.height / 2)];
    const pdf = await renderPdf(bytes, w, h);
    if (Math.abs(pdf.ratio - image.width / image.height) > 0.01)
      fail(file, "page ratio differs from the png");
    const png = await pixels(readFileSync(pngFile), w, h);
    const { mean, bad } = difference(pdf.data, png.data);
    if (mean > 4 || bad > 0.01)
      fail(
        file,
        `differs from the png (mean ${mean.toFixed(1)}, bad ${bad.toFixed(3)})`,
      );
    if (/\/Subtype\s*\/Image/.test(bytes.toString("latin1")))
      fail(file, "pdf is not vector");
  } else if (file === "favicon.ico") {
    const sizes = [];
    if (bytes.readUInt16LE(2) === 1)
      for (let i = 0; i < bytes.readUInt16LE(4); i++)
        sizes.push(bytes[6 + i * 16]);
    if (sizes.join(",") !== "16,32,48") fail(file, `sizes are ${sizes}`);
  }
}

const zipPath = `${root}.zip`;
if (!existsSync(zipPath)) fail(`${name}.zip`, "missing");
else {
  const zip = unzipSync(new Uint8Array(readFileSync(zipPath)));
  const entries = Object.keys(zip).sort();
  const want = found.map((f) => `${name}/${f}`).sort();
  if (entries.join() !== want.join())
    fail(`${name}.zip`, "entries differ from the folder");
  else
    for (const entry of entries)
      if (
        !readFileSync(join(root, "..", entry)).equals(Buffer.from(zip[entry]))
      )
        fail(`${name}.zip`, `${entry} differs`);
}

for (const error of errors.slice(0, 40)) console.log(error);
console.log(
  `check-kit ${name}: ${errors.length} error(s), ${found.length} files`,
);
process.exit(errors.length ? 1 : 0);
