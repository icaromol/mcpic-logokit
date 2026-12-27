import { traceRgba } from "@mcpic/svgify";
import { Resvg } from "@resvg/resvg-wasm";
import { analyzeLayers, mapLayers } from "./layers.ts";
import { loadArt } from "./load.ts";
import type { Art } from "./types.ts";

const TRACE_SIZE = 1024;
const PAINTED = /(\s(?:fill|stroke)=")(?!none")[^"]*"/g;

const cache = new WeakMap<Art, Art>();

export const hasHoles = (art: Art): boolean =>
  analyzeLayers(art).some((layer) => layer.hole);

/**
 * The silhouette with the inner shapes cut out, as plain paths. Painting the holes white over black
 * and tracing the result handles strokes, clips and gradients, which path booleans do not.
 */
export function knockout(art: Art): Art {
  const known = cache.get(art);
  if (known) return known;

  const body = mapLayers(art, (layer) =>
    layer.tag.replace(PAINTED, `$1${layer.hole ? "#ffffff" : "#000000"}"`),
  );
  const resvg = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.width} ${art.height}">${art.defs ? `<defs>${art.defs}</defs>` : ""}${body}</svg>`,
    {
      fitTo: {
        mode: art.width >= art.height ? "width" : "height",
        value: TRACE_SIZE,
      },
    },
  );
  const image = resvg.render();
  const { width, height } = image;
  const premultiplied = image.pixels;
  image.free();
  resvg.free();

  // Premultiplied: red is white coverage, so what is left of alpha is the ink.
  const ink = new Uint8Array(premultiplied.length);
  for (let i = 0; i < ink.length; i += 4) {
    ink[i + 3] = Math.max(
      0,
      (premultiplied[i + 3] ?? 0) - (premultiplied[i] ?? 0),
    );
  }
  const cut = loadArt(traceRgba(ink, width, height, "balanced"), "k-");
  cache.set(art, cut);
  return cut;
}
