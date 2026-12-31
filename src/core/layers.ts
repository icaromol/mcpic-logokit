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
  /** The `<g>` tags around it. */
  open: string[];
  /** On a plate, or the plate itself: its colour is what makes the logo readable. */
  keepsColor: boolean;
  /** `neighbours`, when `analyze` already had the shape rendered alone. */
  around: string[] | undefined;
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

/** `crisp` turns antialias off, so every pixel has the colour of a shape and none a mix along an edge. */
function render(art: Art, body: string, crisp = false) {
  const defs = art.defs ? `<defs>${art.defs}</defs>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.width} ${art.height}">${defs}${body}</svg>`;
  const resvg = new Resvg(svg, {
    fitTo: {
      mode: art.width >= art.height ? "width" : "height",
      value: ANALYSIS_SIZE,
    },
    // 0 is `optimizeSpeed`, 2 the default `geometricPrecision`.
    shapeRendering: crisp ? 0 : 2,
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
    const layer = { ...shape, keepsColor: false, around: undefined };
    if (!carries) return layer;
    const alone = render(art, wrap(shape)).pixels;
    let area = 0;
    let carried = 0;
    let first = plate.length;
    let last = 0;
    for (let p = 0; p < plate.length; p++) {
      if ((alone[p * 4 + 3] ?? 0) < 128) continue;
      first = Math.min(first, p);
      last = p;
      area++;
      carried += plate[p] ?? 0;
    }
    return {
      ...layer,
      keepsColor: area > 0 && carried / area > PLATE_MAJORITY,
      // Kept as colours, not as pixels: a list per layer does not fit in memory when shapes overlap.
      around: surroundings(pixels, width, showing(alone, pixels), {
        first,
        last,
      }),
    };
  });

  const analysis = { layers, pixels, width, height, depth, plate };
  cache.set(art, analysis);
  return analysis;
}

/** Least share of a shape's border that a colour must take to count as one of its neighbours. */
const NEIGHBOUR_SHARE = 0.05;

/** The colours painted right around the pixels where `shows` is true, as hex, each with at least `share` of them. */
export function surroundings(
  pixels: Uint8Array,
  width: number,
  shows: (p: number) => boolean,
  {
    share = NEIGHBOUR_SHARE,
    first = 0,
    last = pixels.length / 4 - 1,
  }: { share?: number; first?: number; last?: number } = {},
): string[] {
  const size = pixels.length / 4;
  // 1: inside. 2: already counted.
  const seen = new Uint8Array(size);
  for (let p = first; p <= last; p++) if (shows(p)) seen[p] = 1;
  const counts = new Map<number, number>();
  let total = 0;
  const count = (p: number) => {
    if (p < 0 || p >= size || seen[p] || (pixels[p * 4 + 3] ?? 0) < 250) return;
    seen[p] = 2;
    const color =
      ((pixels[p * 4] ?? 0) << 16) |
      ((pixels[p * 4 + 1] ?? 0) << 8) |
      (pixels[p * 4 + 2] ?? 0);
    counts.set(color, (counts.get(color) ?? 0) + 1);
    total++;
  };
  // Two pixels out, past the blend of the edge.
  for (let p = first; p <= last; p++) {
    if (seen[p] !== 1) continue;
    const x = p % width;
    if (x > 1) count(p - 2);
    if (x < width - 2) count(p + 2);
    count(p - 2 * width);
    count(p + 2 * width);
  }
  return [...counts]
    .filter(([, count]) => count >= total * share)
    .map(([color]) => `#${color.toString(16).padStart(6, "0")}`);
}

/** Where a shape rendered `alone` is what shows, not covered by later shapes. */
const showing = (alone: Uint8Array, pixels: Uint8Array) => (p: number) => {
  const i = p * 4;
  return (
    (alone[i + 3] ?? 0) >= 250 &&
    pixels[i] === alone[i] &&
    pixels[i + 1] === alone[i + 1] &&
    pixels[i + 2] === alone[i + 2]
  );
};

/** The colours painted right around what shows of a layer's shape, as hex. */
export function neighbours(art: Art, layer: Layer): string[] {
  const { pixels, width } = analyze(art);
  layer.around ??= surroundings(
    pixels,
    width,
    showing(render(art, wrap(layer)).pixels, pixels),
  );
  return layer.around;
}

type Image = Pick<Analysis, "pixels" | "width" | "height">;

const solids = new WeakMap<Art, Image>();

/** The whole art without antialias. */
export function solid(art: Art): Image {
  const known = solids.get(art) ?? render(art, art.body, true);
  solids.set(art, known);
  return known;
}

/** `neighbours` without antialias: no mixed pixel passes for a colour, and a hairline still has pixels of its own. */
export function solidNeighbours(art: Art, layer: Layer): string[] {
  const { pixels, width } = solid(art);
  const alone = render(art, wrap(layer), true).pixels;
  return surroundings(pixels, width, showing(alone, pixels));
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
