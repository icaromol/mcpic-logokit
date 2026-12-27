import { Resvg } from "@resvg/resvg-wasm";
import type { Art } from "./types.ts";

const ANALYSIS_SIZE = 256;
const TOKEN = /<g\b[^>]*\/>|<g\b[^>]*>|<\/g>|<path\b[^>]*>/g;
/** Share of a shape that must lie on earlier shapes for it to count as drawn on top of them. */
const ON_TOP_SHARE = 0.8;
/** Share of a shape that must carry contrasting content for it to count as a backdrop. */
const BACKDROP_SHARE = 0.03;
const DISTINCT_COLOR = 60;

export type Layer = {
  /** The `<path>` tag inside `art.body`. */
  tag: string;
  at: number;
  /** Drawn on another shape, or carrying one: its colour is what makes the logo readable. */
  keepsColor: boolean;
  /** Cut out in the single-colour versions. */
  hole: boolean;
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

function render(art: Art, shape: Shape): Uint8Array {
  const defs = art.defs ? `<defs>${art.defs}</defs>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.width} ${art.height}">${defs}${shape.open.join("")}${shape.tag}${"</g>".repeat(shape.open.length)}</svg>`;
  const resvg = new Resvg(svg, {
    fitTo: {
      mode: art.width >= art.height ? "width" : "height",
      value: ANALYSIS_SIZE,
    },
  });
  const image = resvg.render();
  const { pixels } = image;
  image.free();
  resvg.free();
  return pixels;
}

const cache = new WeakMap<Art, Layer[]>();

export function analyzeLayers(art: Art): Layer[] {
  const known = cache.get(art);
  if (known) return known;

  const layers: Layer[] = [];
  const colors: number[][] = [];
  const areas: number[] = [];
  const carried: number[] = [];
  let owner: Int32Array | undefined;

  for (const shape of shapes(art.body)) {
    const pixels = render(art, shape);
    owner ??= new Int32Array(pixels.length / 4).fill(-1);
    const index = layers.length;
    const below = new Map<number, number>();
    const color = [0, 0, 0];
    let area = 0;
    let covered = 0;
    for (let p = 0; p < owner.length; p++) {
      const alpha = pixels[p * 4 + 3] ?? 0;
      if (alpha < 128) continue;
      area++;
      for (let c = 0; c < 3; c++) {
        color[c] = (color[c] ?? 0) + ((pixels[p * 4 + c] ?? 0) * 255) / alpha;
      }
      const under = owner[p] ?? -1;
      if (under >= 0) {
        covered++;
        below.set(under, (below.get(under) ?? 0) + 1);
      }
      owner[p] = index;
    }
    const mean = color.map((c) => (area ? c / area : 0));
    const onTop = area > 0 && covered / area > ON_TOP_SHARE;
    let hole = false;
    if (onTop) {
      const [parent] = [...below].sort((a, b) => b[1] - a[1])[0] as [
        number,
        number,
      ];
      const parentColor = colors[parent] as number[];
      const distinct =
        Math.hypot(...mean.map((c, i) => c - (parentColor[i] ?? 0))) >
        DISTINCT_COLOR;
      const parentHole = (layers[parent] as Layer).hole;
      hole = distinct ? !parentHole : parentHole;
      if (distinct) carried[parent] = (carried[parent] ?? 0) + area;
    }
    layers.push({ tag: shape.tag, at: shape.at, keepsColor: onTop, hole });
    colors.push(mean);
    areas.push(area);
  }

  for (const [i, layer] of layers.entries()) {
    if ((carried[i] ?? 0) > (areas[i] ?? 0) * BACKDROP_SHARE) {
      layer.keepsColor = true;
    }
  }
  cache.set(art, layers);
  return layers;
}

/** Rewrites each `<path>` tag of the body. */
export function mapLayers(art: Art, edit: (layer: Layer) => string): string {
  let out = "";
  let end = 0;
  for (const layer of analyzeLayers(art)) {
    out += art.body.slice(end, layer.at) + edit(layer);
    end = layer.at + layer.tag.length;
  }
  return out + art.body.slice(end);
}
