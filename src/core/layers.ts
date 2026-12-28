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
    if (!carries) return { tag: shape.tag, at: shape.at, keepsColor: false };
    const alone = render(
      art,
      `${shape.open.join("")}${shape.tag}${"</g>".repeat(shape.open.length)}`,
    ).pixels;
    let area = 0;
    let carried = 0;
    for (let p = 0; p < plate.length; p++) {
      if ((alone[p * 4 + 3] ?? 0) < 128) continue;
      area++;
      carried += plate[p] ?? 0;
    }
    return {
      tag: shape.tag,
      at: shape.at,
      keepsColor: area > 0 && carried / area > PLATE_MAJORITY,
    };
  });

  const analysis = { layers, pixels, width, height, depth, plate };
  cache.set(art, analysis);
  return analysis;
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
