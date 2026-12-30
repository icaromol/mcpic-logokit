import { Resvg } from "@resvg/resvg-wasm";
import { findRegions } from "./regions.ts";
import type { Art } from "./types.ts";

const ANALYSIS_SIZE = 1024;
const TOKEN = /<g\b[^>]*\/>|<g\b[^>]*>|<\/g>|<path\b[^>]*>/g;
/** Share of a shape that must lie on a plate for it to keep its colour. */
const PLATE_MAJORITY = 0.5;

export type Layer = {
  /** The `<path>` tag inside `art.body`. */
  tag: string;
  at: number;
  /** On a plate, or the plate itself: its colour is what makes the logo readable. */
  keepsColor: boolean;
  /** Pixels where a shape that keeps its colour is what shows, not covered by later shapes. */
  shows: number[];
};

export type Analysis = {
  layers: Layer[];
  /** Premultiplied RGBA of the whole art. */
  pixels: Uint8Array;
  width: number;
  height: number;
  /** Per pixel, see `findRegions`. */
  depth: Uint8Array;
  /** 1 where the pixel is part of a plate, see `findRegions`. */
  plate: Uint8Array;
};

type Shape = { tag: string; at: number; open: string[] };

const wrap = (shape: Shape) =>
  `${shape.open.join("")}${shape.tag}${"</g>".repeat(shape.open.length)}`;

function shapes(body: string): Shape[] {
  const open: string[] = [];
  const found: Shape[] = [];
  for (const match of body.matchAll(TOKEN)) {
    const [tag] = match;
    if (tag === "</g>") open.pop();
    else if (tag.startsWith("<g")) {
      if (!tag.endsWith("/>")) open.push(tag);
    } else found.push({ tag, at: match.index, open: [...open] });
  }
  return found;
}

function render(art: Art, body: string) {
  const defs = art.defs ? `<defs>${art.defs}</defs>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.width} ${art.height}">${defs}${body}</svg>`;
  const resvg = new Resvg(svg, {
    fitTo: {
      mode: art.width >= art.height ? "width" : "height",
      value: ANALYSIS_SIZE,
    },
  });
  const image = resvg.render();
  const { pixels, width, height } = image;
  image.free();
  resvg.free();
  return { pixels, width, height };
}

const cache = new WeakMap<Art, Analysis>();

export function analyze(art: Art): Analysis {
  const known = cache.get(art);
  if (known) return known;

  const { pixels, width, height } = render(art, art.body);
  const { depth, plate } = findRegions(pixels, width, height);
  const carries = depth.some((level) => level % 2 === 1);
  const layers = shapes(art.body).map((shape): Layer => {
    const hidden = {
      tag: shape.tag,
      at: shape.at,
      keepsColor: false,
      shows: [],
    };
    if (!carries) return hidden;
    const alone = render(art, wrap(shape)).pixels;
    let area = 0;
    let carried = 0;
    const shows: number[] = [];
    for (let p = 0; p < plate.length; p++) {
      if ((alone[p * 4 + 3] ?? 0) < 128) continue;
      area++;
      carried += plate[p] ?? 0;
      const i = p * 4;
      if (
        (alone[i + 3] ?? 0) >= 250 &&
        pixels[i] === alone[i] &&
        pixels[i + 1] === alone[i + 1] &&
        pixels[i + 2] === alone[i + 2]
      )
        shows.push(p);
    }
    const keepsColor = area > 0 && carried / area > PLATE_MAJORITY;
    return keepsColor ? { ...hidden, keepsColor, shows } : hidden;
  });

  const analysis = { layers, pixels, width, height, depth, plate };
  cache.set(art, analysis);
  return analysis;
}

/** Least share of a shape's border that a colour must take to count as one of its neighbours. */
const NEIGHBOUR_SHARE = 0.05;

/** The colours painted right around what shows of a layer's shape, as hex. */
export function neighbours(art: Art, layer: Layer): string[] {
  const { pixels, width } = analyze(art);
  const size = pixels.length / 4;
  // 1: the shape shows here. 2: already counted.
  const seen = new Uint8Array(size);
  for (const p of layer.shows) seen[p] = 1;
  const counts = new Map<string, number>();
  let total = 0;
  const count = (p: number) => {
    if (p < 0 || p >= size || seen[p] || (pixels[p * 4 + 3] ?? 0) < 250) return;
    seen[p] = 2;
    const hex = `#${[0, 1, 2].map((c) => (pixels[p * 4 + c] ?? 0).toString(16).padStart(2, "0")).join("")}`;
    counts.set(hex, (counts.get(hex) ?? 0) + 1);
    total++;
  };
  // Two pixels out, past the blend of the edge.
  for (const p of layer.shows) {
    const x = p % width;
    if (x > 1) count(p - 2);
    if (x < width - 2) count(p + 2);
    count(p - 2 * width);
    count(p + 2 * width);
  }
  return [...counts]
    .filter(([, count]) => count >= total * NEIGHBOUR_SHARE)
    .map(([hex]) => hex);
}

/** Rewrites each `<path>` tag of the body. */
export function mapLayers(art: Art, edit: (layer: Layer) => string): string {
  let out = "";
  let end = 0;
  for (const layer of analyze(art).layers) {
    out += art.body.slice(end, layer.at) + edit(layer);
    end = layer.at + layer.tag.length;
  }
  return out + art.body.slice(end);
}
