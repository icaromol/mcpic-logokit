// Builds a small correct kit by hand, then plants one defect at a time: the gate must reject each.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { zipSync } from "fflate";

const COLORS = {
  "color-on-dark": "#7cc4ff",
  "color-dark": "#7cc4ff",
  "color-light": "#0d62b8",
  white: "#ffffff",
  black: "#000000",
};
const webp = Buffer.from("RIFF\x10\0\0\0WEBPVP8L\0\0\0\0", "latin1");

function png(width, height, color, background) {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  context.fillStyle = color;
  context.fillRect(width / 4, height / 4, width / 2, height / 2);
  return canvas.toBuffer("image/png");
}

function pdf(color, background) {
  const rgb = (hex) =>
    [1, 3, 5]
      .map((i) => (Number.parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4))
      .join(" ");
  const stream = `${background ? `${rgb(background)} rg 0 0 100 100 re f\n` : ""}${rgb(color)} rg 25 25 50 50 re f`;
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 100 100]/Contents 4 0 R>>",
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 5\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<</Size 5/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const work = mkdtempSync(join(tmpdir(), "selftest-"));
const good = join(work, "good", "demo");
mkdirSync(join(good, "icon"), { recursive: true });
mkdirSync(join(good, "icons"));
for (const [scheme, color] of Object.entries(COLORS)) {
  const background = scheme === "color-on-dark" ? "#0f1115" : undefined;
  const base = join(good, "icon", `demo-icon-${scheme}`);
  const rect = background
    ? `<rect width="100" height="100" fill="${background}"/>`
    : "";
  writeFileSync(
    `${base}.svg`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><title>demo</title>${rect}<path fill="${color}" d="M25 25H75V75H25Z"/></svg>`,
  );
  writeFileSync(`${base}.png`, png(1024, 1024, color, background));
  writeFileSync(`${base}.webp`, webp);
  writeFileSync(`${base}.pdf`, pdf(color, background));
}
for (const size of [180, 192, 400, 512])
  writeFileSync(
    join(good, "icons", `icon-${size}.png`),
    png(size, size, "#7cc4ff"),
  );
writeFileSync(
  join(good, "social-preview.png"),
  png(1280, 640, "#7cc4ff", "#0f1115"),
);
const ico = Buffer.alloc(6 + 48);
ico.writeUInt16LE(1, 2);
ico.writeUInt16LE(3, 4);
[16, 32, 48].forEach((size, i) => {
  ico[6 + i * 16] = size;
});
writeFileSync(join(good, "favicon.ico"), ico);

function zip(dir) {
  const entries = {};
  for (const e of readdirSync(dir, { recursive: true, withFileTypes: true }))
    if (e.isFile()) {
      const path = join(e.parentPath, e.name);
      entries[`${basename(dir)}/${relative(dir, path)}`] = new Uint8Array(
        readFileSync(path),
      );
    }
  writeFileSync(`${dir}.zip`, zipSync(entries));
}

const icon = (dir, scheme, ext) =>
  join(dir, "icon", `demo-icon-${scheme}.${ext}`);
const edit = (file, from, to) => {
  const text = readFileSync(file, "latin1");
  if (!text.includes(from)) throw new Error(`nothing to plant: ${from}`);
  writeFileSync(file, text.replace(from, to), "latin1");
};
const defects = {
  none: () => {},
  "missing file": (d) => unlinkSync(icon(d, "black", "webp")),
  "extra file": (d) => writeFileSync(join(d, "x.txt"), "x"),
  "no title": (d) => edit(icon(d, "white", "svg"), "<title>demo</title>", ""),
  "colour in white": (d) => edit(icon(d, "white", "svg"), "#ffffff", "#ff0000"),
  "low contrast": (d) =>
    writeFileSync(icon(d, "color-light", "png"), png(1024, 1024, "#eeeeee")),
  "colour png in black": (d) =>
    writeFileSync(icon(d, "black", "png"), png(1024, 1024, "#ff0000")),
  "opaque png": (d) =>
    writeFileSync(
      icon(d, "white", "png"),
      png(1024, 1024, "#ffffff", "#000000"),
    ),
  "small png": (d) =>
    writeFileSync(icon(d, "white", "png"), png(512, 512, "#ffffff")),
  "lossy webp": (d) =>
    writeFileSync(icon(d, "white", "webp"), "RIFF0000WEBPVP8 "),
  "wrong pdf": (d) =>
    edit(icon(d, "black", "pdf"), "25 25 50 50 re", "05 05 20 20 re"),
  "wrong social size": (d) =>
    writeFileSync(
      join(d, "social-preview.png"),
      png(640, 640, "#7cc4ff", "#0f1115"),
    ),
  "wrong ico": (d) => writeFileSync(join(d, "favicon.ico"), Buffer.alloc(6)),
  "half a noplate set": (d) =>
    cpSync(icon(d, "white", "svg"), icon(d, "white-noplate", "svg")),
  "stale zip": null,
};

let failures = 0;
for (const [label, plant] of Object.entries(defects)) {
  const dir = join(work, label.replaceAll(" ", "-"), "demo");
  cpSync(good, dir, { recursive: true });
  if (plant) {
    plant(dir);
    zip(dir);
  } else {
    zip(dir);
    edit(icon(dir, "white", "svg"), "<title>demo", "<title>changed");
  }
  const run = spawnSync(
    process.execPath,
    ["scripts/check-kit.mjs", dir, "--icon-only"],
    { encoding: "utf8" },
  );
  const want = label === "none" ? 0 : 1;
  const ok = run.status === want;
  if (!ok) failures++;
  console.log(
    `${ok ? "ok" : "FAIL"} ${label}${ok ? "" : `\n${run.stdout}${run.stderr}`}`,
  );
}
// A kit name may hold "-noplate." without the kit having noplate versions.
const odd = join(work, "odd-name", "brand-noplate.test");
cpSync(good, odd, { recursive: true });
for (const file of readdirSync(join(odd, "icon")))
  renameSync(
    join(odd, "icon", file),
    join(odd, "icon", file.replace("demo", "brand-noplate.test")),
  );
zip(odd);
const oddRun = spawnSync(
  process.execPath,
  ["scripts/check-kit.mjs", odd, "--icon-only"],
  { encoding: "utf8" },
);
if (oddRun.status !== 0) failures++;
console.log(
  oddRun.status === 0
    ? "ok noplate in the kit name"
    : `FAIL noplate in the kit name\n${oddRun.stdout}${oddRun.stderr}`,
);
// A label on the icon only: both lockups have noplate versions, the wordmark has none.
const lockup = join(work, "noplate-lockups", "demo");
cpSync(good, lockup, { recursive: true });
for (const layout of ["icon", "wordmark", "horizontal", "stacked"]) {
  mkdirSync(join(lockup, layout), { recursive: true });
  for (const file of readdirSync(join(good, "icon"))) {
    const to = file.replace("icon", layout);
    cpSync(join(good, "icon", file), join(lockup, layout, to));
    if (layout !== "wordmark" && /-(white|black)\./.test(file))
      cpSync(
        join(good, "icon", file),
        join(lockup, layout, to.replace(".", "-noplate.")),
      );
  }
}
for (const removed of [undefined, "horizontal", "stacked"]) {
  const label = removed ? `no noplate in ${removed}` : "noplate lockups";
  const dir = join(work, label.replaceAll(" ", "-"), "demo");
  if (dir !== lockup) cpSync(lockup, dir, { recursive: true });
  if (removed)
    for (const file of readdirSync(join(dir, removed)))
      if (file.includes("-noplate.")) unlinkSync(join(dir, removed, file));
  zip(dir);
  const run = spawnSync(process.execPath, ["scripts/check-kit.mjs", dir], {
    encoding: "utf8",
  });
  const ok = run.status === (removed ? 1 : 0);
  if (!ok) failures++;
  console.log(
    `${ok ? "ok" : "FAIL"} ${label}${ok ? "" : `\n${run.stdout}${run.stderr}`}`,
  );
}
rmSync(work, { recursive: true, force: true });
console.log(`selftest: ${failures} failure(s)`);
process.exit(failures ? 1 : 0);
