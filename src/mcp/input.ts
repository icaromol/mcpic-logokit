import { readFile, stat } from "node:fs/promises";
import { extname, isAbsolute } from "node:path";
import { traceRgba } from "@mcpic/svgify";
import { Resvg } from "@resvg/resvg-wasm";
import { jpegOrientation, pngOrientation } from "./orientation.ts";

const MAX_BYTES = 25 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const TRACE_SIZE = 1024;
/** Largest channel difference from the background colour that still counts as background. */
const TOLERANCE = 32;
const FLAT_SHARE = 0.95;
const MIN_LEFT_SHARE = 0.005;
/** How far past the cleared/kept boundary the kept pixel is compared with the background. */
const FADE_STEP = 8;
const MAX_FADING_SHARE = 0.5;
const MAX_COLOURS = 24;
/** RGB distance a bucket mean must keep from every colour already in the palette. */
const MIN_PALETTE_DISTANCE = 32;
const ALPHA_THRESHOLD = 128;

export type Input = { svg: string; removedBackground: boolean };

type Size = { width: number; height: number };
type Raster = Size & { pixels: Uint8Array };

function pngSize(bytes: Uint8Array): Size {
  if (bytes.length < 24 || PNG_SIGNATURE.some((b, i) => bytes[i] !== b)) {
    throw new Error("The file is not a valid PNG.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function jpegSize(bytes: Uint8Array): Size {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length && bytes[at] === 0xff) {
      const marker = bytes[at + 1] ?? 0;
      // Start of frame, except the DHT, JPG and DAC markers that share its range.
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        ![0xc4, 0xc8, 0xcc].includes(marker)
      ) {
        return {
          height: view.getUint16(at + 5),
          width: view.getUint16(at + 7),
        };
      }
      at += marker === 0xff ? 1 : 2 + view.getUint16(at + 2);
    }
  }
  throw new Error("The file is not a valid JPEG.");
}

/** Upright straight RGBA, longest side at most TRACE_SIZE. */
function decode(
  bytes: Uint8Array,
  mime: string,
  size: Size,
  orientation: number,
): Raster {
  const scale = Math.min(1, TRACE_SIZE / Math.max(size.width, size.height));
  // The image as stored; orientations 5 to 8 swap its sides on screen.
  const w = Math.max(1, Math.round(size.width * scale));
  const h = Math.max(1, Math.round(size.height * scale));
  const [width, height] = orientation >= 5 ? [h, w] : [w, h];
  const matrix = [
    [1, 0, 0, 1, 0, 0],
    [-1, 0, 0, 1, w, 0],
    [-1, 0, 0, -1, w, h],
    [1, 0, 0, -1, 0, h],
    [0, 1, 1, 0, 0, 0],
    [0, 1, -1, 0, h, 0],
    [0, -1, -1, 0, h, w],
    [0, -1, 1, 0, 0, w],
  ][orientation - 1];
  const href = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  const resvg = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image href="${href}" width="${w}" height="${h}" preserveAspectRatio="none" transform="matrix(${matrix?.join(" ")})"/></svg>`,
  );
  const image = resvg.render();
  const pixels = Uint8Array.from(image.pixels);
  image.free();
  resvg.free();
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] ?? 0;
    if (alpha === 0 || alpha === 255) continue;
    for (let c = i; c < i + 3; c++) {
      pixels[c] = Math.min(255, Math.round(((pixels[c] ?? 0) * 255) / alpha));
    }
  }
  return { width, height, pixels };
}

const isOpaque = ({ pixels }: Raster) => {
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] !== 255) return false;
  }
  return true;
};

/** Clears every pixel of the flat border colour, including areas enclosed by the logo. */
function removeBackground({ width, height, pixels }: Raster): void {
  const border: number[] = [];
  for (let x = 0; x < width; x++) border.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) {
    border.push(y * width, y * width + width - 1);
  }
  const background = [0, 1, 2].map((c) => {
    const values = border
      .map((p) => pixels[p * 4 + c] ?? 0)
      .sort((a, b) => a - b);
    return values[values.length >> 1] ?? 0;
  });
  const matches = (p: number) =>
    background.every(
      (value, c) => Math.abs((pixels[p * 4 + c] ?? 0) - value) <= TOLERANCE,
    );
  const notFlat = new Error(
    "The background is not a flat colour, so it cannot be removed: give an SVG or a PNG with a transparent background.",
  );
  if (border.filter(matches).length < border.length * FLAT_SHARE) {
    throw notFlat;
  }

  const cleared = new Uint8Array(width * height);
  for (let p = 0; p < cleared.length; p++) cleared[p] = matches(p) ? 1 : 0;

  // A real logo edge jumps away from the background; a fading one barely moves.
  const distance = (p: number) =>
    Math.max(
      ...background.map((value, c) =>
        Math.abs((pixels[p * 4 + c] ?? 0) - value),
      ),
    );
  let edges = 0;
  let fading = 0;
  for (let p = 0; p < cleared.length; p++) {
    if (!cleared[p]) continue;
    const x = p % width;
    const y = Math.floor(p / width);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const farX = x + dx * FADE_STEP;
      const farY = y + dy * FADE_STEP;
      if (farX < 0 || farX >= width || farY < 0 || farY >= height) continue;
      const kept = (y + dy) * width + x + dx;
      const inside = farY * width + farX;
      if (cleared[kept] || cleared[inside]) continue;
      edges++;
      if (distance(inside) <= 2 * TOLERANCE) fading++;
    }
  }
  if (fading > edges * MAX_FADING_SHARE) throw notFlat;

  const left = cleared.reduce((sum, v) => sum + (1 - v), 0);
  if (left < width * height * MIN_LEFT_SHARE) {
    throw new Error("Nothing is left after removing the background colour.");
  }
  for (let p = 0; p < cleared.length; p++) {
    if (cleared[p]) pixels.fill(0, p * 4, p * 4 + 4);
  }
}

/** Opaque pixels snap to the most frequent colours, alpha becomes 0 or 255. */
function reducePalette({ pixels }: Raster): void {
  const buckets = new Map<number, number[]>();
  for (let i = 0; i < pixels.length; i += 4) {
    if ((pixels[i + 3] ?? 0) < ALPHA_THRESHOLD) continue;
    const r = pixels[i] ?? 0;
    const g = pixels[i + 1] ?? 0;
    const b = pixels[i + 2] ?? 0;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) ?? [0, 0, 0, 0];
    bucket[0] = (bucket[0] ?? 0) + 1;
    bucket[1] = (bucket[1] ?? 0) + r;
    bucket[2] = (bucket[2] ?? 0) + g;
    bucket[3] = (bucket[3] ?? 0) + b;
    buckets.set(key, bucket);
  }

  const palette: number[][] = [];
  const byFrequency = [...buckets.values()].sort(
    (a, b) => (b[0] ?? 0) - (a[0] ?? 0),
  );
  for (const [count = 1, r = 0, g = 0, b = 0] of byFrequency) {
    if (palette.length === MAX_COLOURS) break;
    const mean = [r / count, g / count, b / count];
    const far = palette.every(
      (kept) =>
        Math.hypot(
          (kept[0] ?? 0) - (mean[0] ?? 0),
          (kept[1] ?? 0) - (mean[1] ?? 0),
          (kept[2] ?? 0) - (mean[2] ?? 0),
        ) > MIN_PALETTE_DISTANCE,
    );
    if (far) palette.push(mean.map(Math.round));
  }

  for (let i = 0; i < pixels.length; i += 4) {
    if ((pixels[i + 3] ?? 0) < ALPHA_THRESHOLD) {
      pixels.fill(0, i, i + 4);
      continue;
    }
    let nearest = palette[0] ?? [0, 0, 0];
    let best = Number.POSITIVE_INFINITY;
    for (const colour of palette) {
      const dr = (colour[0] ?? 0) - (pixels[i] ?? 0);
      const dg = (colour[1] ?? 0) - (pixels[i + 1] ?? 0);
      const db = (colour[2] ?? 0) - (pixels[i + 2] ?? 0);
      const squared = dr * dr + dg * dg + db * db;
      if (squared < best) {
        best = squared;
        nearest = colour;
      }
    }
    pixels[i] = nearest[0] ?? 0;
    pixels[i + 1] = nearest[1] ?? 0;
    pixels[i + 2] = nearest[2] ?? 0;
    pixels[i + 3] = 255;
  }
}

/** The initialised codecs from `loadCodecs()` are required. */
export async function readInput(
  path: string,
  options: { removeBackground: boolean } = { removeBackground: true },
): Promise<Input> {
  if (!isAbsolute(path)) {
    throw new Error(`The path must be absolute: ${path}`);
  }
  const extension = extname(path).toLowerCase();
  const jpeg = extension === ".jpg" || extension === ".jpeg";
  if (!(jpeg || extension === ".svg" || extension === ".png")) {
    throw new Error(
      `Unsupported file type "${extension}": give an SVG, a PNG or a JPEG.`,
    );
  }

  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    throw new Error(`File not found: ${path}`);
  }
  if (size > MAX_BYTES) {
    throw new Error(`The file is larger than 25 MB: ${path}`);
  }

  if (extension === ".svg") {
    return { svg: await readFile(path, "utf8"), removedBackground: false };
  }

  const bytes = new Uint8Array(await readFile(path));
  const raster = jpeg
    ? decode(bytes, "image/jpeg", jpegSize(bytes), jpegOrientation(bytes))
    : decode(bytes, "image/png", pngSize(bytes), pngOrientation(bytes));
  const opaque = isOpaque(raster);
  if (opaque) {
    if (!options.removeBackground) {
      throw new Error(
        "The image is opaque: it needs a transparent background, or background removal turned on.",
      );
    }
    removeBackground(raster);
  }
  reducePalette(raster);
  return {
    svg: traceRgba(raster.pixels, raster.width, raster.height, "balanced"),
    removedBackground: opaque,
  };
}
