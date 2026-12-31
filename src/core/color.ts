import { Resvg } from "@resvg/resvg-wasm";
import { bareIsGood, hasHoles, knockout } from "./knockout.ts";
import {
  analyze,
  type Layer,
  mapLayers,
  neighbours,
  solid,
  solidNeighbours,
  surroundings,
} from "./layers.ts";
import { type Art, DARK_BACKGROUND, type Scheme } from "./types.ts";

const PAINT = /(\s(?:fill|stroke|stop-color)=")([^"]*)"/g;
const GRADIENT =
  /<(linearGradient|radialGradient)\b(?:[^>]*\/>|[\s\S]*?<\/\1>)/g;
const MIN_CONTRAST = 3;
/** Under this against the dark page a colour is ink: it turns light instead of being nudged up to the minimum. */
const INK_CONTRAST = 1.5;
// Chroma, not HSL saturation: saturation reads an off-white such as #eceef2 as coloured.
const NEUTRAL_CHROMA = 0.1;
const LIGHT_BACKGROUND = "#ffffff";
const LIGHT_NEUTRAL = "#0f1115";
const DETAIL_SIZE = 256;
const DETAIL_STEP = 96;
const DETAIL_SHARE = 0.002;

type Rgb = [number, number, number];

function parseHex(value: string): Rgb | undefined {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  const hex = m?.[1];
  if (!hex) return undefined;
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

const toHex = ([r, g, b]: Rgb) =>
  `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

function luminance([r, g, b]: Rgb): number {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

export function contrast(a: string, b: string): number {
  const [high, low] = [a, b]
    .map((c) => luminance(parseHex(c) ?? [0, 0, 0]))
    .sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

function toHsl([r, g, b]: Rgb): Rgb {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255] as Rgb;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === rn) h = ((gn - bn) / d + 6) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function fromHsl([h, s, l]: Rgb): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const sector = Math.floor(h / 60) % 6;
  const [r, g, b] = (
    [
      [c, x, 0],
      [x, c, 0],
      [0, c, x],
      [0, x, c],
      [x, 0, c],
      [c, 0, x],
    ] as Rgb[]
  )[sector] as Rgb;
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

const readsOn = (color: string) => (other: string) =>
  contrast(color, other) >= MIN_CONTRAST;

/** The colours a `fill` or `stroke` value puts on screen: its own, or the stops of the gradient it points at. */
function colorsOf(value: string, defs: string): string[] {
  const id = /^url\(#([^)]*)\)$/.exec(value)?.[1];
  if (!id) return [value];
  const gradient = defs
    .match(GRADIENT)
    ?.find((tag) => / id="([^"]*)"/.exec(tag)?.[1] === id);
  return Array.from(gradient?.matchAll(PAINT) ?? [], (m) => m[2] as string);
}

/** `beside` gives the colours that may touch the shape, given the light colour its ink would turn into. */
function adjust(
  value: string,
  background: string,
  dark: boolean,
  beside?: (light: string) => string[],
): string {
  const rgb = parseHex(value);
  if (!rgb || contrast(value, background) >= MIN_CONTRAST) return value;
  const [h, s, l] = toHsl(rgb);
  if ((Math.max(...rgb) - Math.min(...rgb)) / 255 < NEUTRAL_CHROMA)
    return dark ? "#ffffff" : LIGHT_NEUTRAL;
  const direction = dark ? 0.01 : -0.01;
  const from = (start: number) => {
    for (let next = start; next >= 0 && next <= 1; next += direction) {
      const candidate = toHex(fromHsl([h, s, next]));
      if (contrast(candidate, background) >= MIN_CONTRAST) return candidate;
    }
    return dark ? "#ffffff" : "#000000";
  };
  if (!dark || contrast(value, background) >= INK_CONTRAST)
    return from(l + direction);
  // Mirrored lightness keeps ink light on a dark page, and apart from the colours that only needed a nudge.
  const light = from(1 - l);
  // An outline around white must still read against it. If light does not read against all of those, the tone
  // with the better worst contrast against them wins.
  const against = beside?.(light).filter(readsOn(value)) ?? [];
  if (against.every(readsOn(light))) return light;
  const nudged = from(l + direction);
  const worst = (color: string) =>
    Math.min(...against.map((other) => contrast(color, other)));
  return worst(nudged) > worst(light) ? nudged : light;
}

/**
 * Shapes inside the logo keep their colour. The exception, on the dark schemes, is ink that reads against nothing
 * around it (under 3:1 with every neighbour) and turned light reads against all of it. One ink shape that does read
 * where it is (an outline, the dark side of a plate) means the logo draws with that darkness, so none is touched.
 * Returns the rewritten tags by their position in the body.
 */
function lightenInk(art: Art, layers: Layer[]): Map<number, string> {
  const lightened = new Map<number, string>();
  for (const layer of layers) {
    if (!layer.keepsColor) continue;
    let around: string[] | undefined;
    let reads = false;
    const tag = layer.tag.replace(
      PAINT,
      (whole, head: string, value: string): string => {
        if (
          !parseHex(value) ||
          contrast(value, DARK_BACKGROUND) >= INK_CONTRAST
        )
          return whole;
        around ??= neighbours(art, layer);
        if (around.length === 0) return whole;
        if (around.some(readsOn(value))) {
          reads = true;
          return whole;
        }
        const light = [adjust(value, DARK_BACKGROUND, true), "#ffffff"].find(
          (color) => around?.every(readsOn(color)),
        );
        return light ? `${head}${light}"` : whole;
      },
    );
    if (reads) return new Map();
    if (tag !== layer.tag) lightened.set(layer.at, tag);
  }
  return lightened;
}

export function recolor(art: Art, scheme: Scheme): Art {
  if (!scheme.startsWith("color")) {
    const mono = scheme.startsWith("white") ? "#ffffff" : "#000000";
    const paint = (s: string) =>
      s.replace(PAINT, (_, head: string, value: string) =>
        value === "none" ? `${head}none"` : `${head}${mono}"`,
      );
    const shape = hasHoles(art)
      ? knockout(art, scheme.endsWith("noplate") && bareIsGood(art))
      : art;
    return {
      ...shape,
      defs: paint(shape.defs.replace(GRADIENT, "")).trim(),
      body: paint(shape.body),
      hasGradient: false,
    };
  }

  const dark = scheme !== "color-light";
  const background = dark ? DARK_BACKGROUND : LIGHT_BACKGROUND;
  const paint = (s: string, layer?: Layer) =>
    s.replace(PAINT, (_, head: string, value: string) => {
      const beside =
        layer &&
        ((light: string) => [
          // The fill and the stroke of one shape touch each other, and are not among its neighbours.
          ...Array.from(s.matchAll(PAINT), (m) => m[2] as string)
            .flatMap((paint) => colorsOf(paint, art.defs))
            .filter(parseHex),
          // Rendering the shape alone is costly: only when the art has its ink beside a colour it could lose.
          ...(besideInk(value).some(
            (color) => readsOn(value)(color) && !readsOn(light)(color),
          )
            ? solidNeighbours(art, layer)
            : []),
        ]);
      return `${head}${adjust(value, background, dark, beside)}"`;
    });
  // Only what sits on the page is adjusted; a shape inside the logo keeps its own contrast.
  const { layers } = analyze(art);
  const touching = new Map<string, string[]>();
  // Every colour beside a pixel of `value` anywhere in the art: what a shape painted with it may have beside it.
  const besideInk = (value: string) => {
    let found = touching.get(value);
    if (!found) {
      const [r, g, b] = parseHex(value) ?? [];
      const { pixels, width } = solid(art);
      const inked = (p: number) =>
        pixels[p * 4] === r &&
        pixels[p * 4 + 1] === g &&
        pixels[p * 4 + 2] === b &&
        (pixels[p * 4 + 3] ?? 0) >= 250;
      found = surroundings(pixels, width, inked, { share: 0 });
      touching.set(value, found);
    }
    return found;
  };
  const usedBy = (keepsColor: boolean, ref: string) =>
    layers.some(
      (layer) => layer.keepsColor === keepsColor && layer.tag.includes(ref),
    );
  const copies = new Map<string, string>();
  const defs = art.defs.replace(GRADIENT, (gradient) => {
    const id = /\sid="([^"]*)"/.exec(gradient)?.[1];
    const ref = `url(#${id})`;
    const adjusted = paint(gradient);
    if (!usedBy(true, ref)) return adjusted;
    if (adjusted === gradient || !usedBy(false, ref)) return gradient;
    // Shared by both sides: the shape inside keeps the original, the page gets an adjusted copy.
    let copy = `${id}-page`;
    while (`${art.defs}${art.body}`.includes(`id="${copy}"`)) copy += "-page";
    copies.set(ref, `url(#${copy})`);
    return gradient + adjusted.replace(` id="${id}"`, ` id="${copy}"`);
  });
  const ink = dark ? lightenInk(art, layers) : new Map<number, string>();
  const body = mapLayers(art, (layer) =>
    layer.keepsColor
      ? (ink.get(layer.at) ?? layer.tag)
      : paint(layer.tag, layer).replace(
          /url\(#[^)]*\)/g,
          (ref) => copies.get(ref) ?? ref,
        ),
  );
  return { ...art, defs, body };
}

export function losesDetail(art: Art): boolean {
  const defs = art.defs ? `<defs>${art.defs}</defs>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.width} ${art.height}">${defs}${art.body}</svg>`;
  const resvg = new Resvg(svg, {
    fitTo: {
      mode: art.width >= art.height ? "width" : "height",
      value: DETAIL_SIZE,
    },
  });
  const image = resvg.render();
  const { width, height } = image;
  const data = image.pixels;
  image.free();
  resvg.free();

  const opaque = (i: number) => (data[i * 4 + 3] ?? 0) >= 250;
  const differs = (i: number, j: number) =>
    [0, 1, 2].some(
      (c) =>
        Math.abs((data[i * 4 + c] ?? 0) - (data[j * 4 + c] ?? 0)) > DETAIL_STEP,
    );
  let pixels = 0;
  let pairs = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!opaque(i)) continue;
      pixels++;
      if (x + 1 < width && opaque(i + 1) && differs(i, i + 1)) pairs++;
      if (y + 1 < height && opaque(i + width) && differs(i, i + width)) pairs++;
    }
  }
  return pairs > pixels * DETAIL_SHARE;
}
