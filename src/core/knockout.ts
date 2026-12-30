import { traceRgba } from "@mcpic/svgify";
import { analyze } from "./layers.ts";
import { loadArt } from "./load.ts";
import { SOLID_ALPHA } from "./regions.ts";
import type { Art } from "./types.ts";

const cuts = new WeakMap<Art, Art>();
const bares = new WeakMap<Art, Art>();
const verdicts = new WeakMap<Art, boolean>();

export const hasHoles = (art: Art): boolean =>
  analyze(art).depth.some((depth) => depth > 0);

/** Least share of the plate that its content must cover for the label-free version to be worth shipping. */
const BARE_MIN_CONTENT = 0.03;
/** More separate pieces of content than this means the label was shaded and the content shattered. */
const BARE_MAX_PIECES = 30;

/** Whether dropping the label leaves the content whole: enough of it, in a few pieces. */
export function bareIsGood(art: Art): boolean {
  const known = verdicts.get(art);
  if (known !== undefined) return known;
  const good = measureBare(art);
  verdicts.set(art, good);
  return good;
}

function measureBare(art: Art): boolean {
  const { depth, plate, width, height } = analyze(art);
  const size = width * height;
  const content = new Uint8Array(size);
  let platePixels = 0;
  let contentPixels = 0;
  for (let p = 0; p < size; p++) {
    if (!plate[p]) continue;
    platePixels++;
    if ((depth[p] ?? 0) % 2 === 1) {
      content[p] = 1;
      contentPixels++;
    }
  }
  if (contentPixels < platePixels * BARE_MIN_CONTENT) return false;

  let pieces = 0;
  const stack: number[] = [];
  for (let seed = 0; seed < size; seed++) {
    if (!content[seed]) continue;
    if (++pieces > BARE_MAX_PIECES) return false;
    content[seed] = 0;
    stack.push(seed);
    while (stack.length > 0) {
      const p = stack.pop() as number;
      const x = p % width;
      for (const q of [
        x > 0 ? p - 1 : -1,
        x < width - 1 ? p + 1 : -1,
        p - width,
        p + width,
      ]) {
        if (q >= 0 && q < size && content[q]) {
          content[q] = 0;
          stack.push(q);
        }
      }
    }
  }
  return true;
}

/**
 * The silhouette with the content of each plate cut out, as plain paths: odd depth is cut, even depth is ink.
 * With `bare`, inside a plate the parity is inverted: the label goes and its content stays.
 * Tracing the rendered mask handles strokes, clips and gradients, which path booleans do not.
 */
export function knockout(art: Art, bare = false): Art {
  const cache = bare ? bares : cuts;
  const known = cache.get(art);
  if (known) return known;

  const { pixels, depth, plate, width, height } = analyze(art);
  const ink = new Uint8Array(pixels.length);
  for (let p = 0; p < depth.length; p++) {
    const odd = (depth[p] ?? 0) % 2 === 1;
    if (odd !== Boolean(bare && plate[p])) continue;
    const alpha = pixels[p * 4 + 3] ?? 0;
    // A see-through hole deeper than the plate is inked whole: it was enclosed by a shape that is now cut.
    ink[p * 4 + 3] = alpha < SOLID_ALPHA && depth[p] ? 255 : alpha;
  }
  const cut = loadArt(traceRgba(ink, width, height, "balanced"), "k-");
  cache.set(art, cut);
  return cut;
}
