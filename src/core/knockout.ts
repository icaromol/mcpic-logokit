import { traceRgba } from "@mcpic/svgify";
import { analyze } from "./layers.ts";
import { loadArt } from "./load.ts";
import type { Art } from "./types.ts";

const cache = new WeakMap<Art, Art>();

export const hasHoles = (art: Art): boolean =>
  analyze(art).depth.some((depth) => depth > 0);

/**
 * The silhouette with the content of each plate cut out, as plain paths: odd depth is cut, even depth is ink.
 * Tracing the rendered mask handles strokes, clips and gradients, which path booleans do not.
 */
export function knockout(art: Art): Art {
  const known = cache.get(art);
  if (known) return known;

  const { pixels, depth, width, height } = analyze(art);
  const ink = new Uint8Array(pixels.length);
  for (let p = 0; p < depth.length; p++) {
    if ((depth[p] ?? 0) % 2 === 0) ink[p * 4 + 3] = pixels[p * 4 + 3] ?? 0;
  }
  const cut = loadArt(traceRgba(ink, width, height, "balanced"), "k-");
  cache.set(art, cut);
  return cut;
}
