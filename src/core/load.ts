import { Resvg } from "@resvg/resvg-wasm";
import { splitPaths } from "./split.ts";
import type { Art } from "./types.ts";

const UNSUPPORTED = /<(image|pattern|mask|filter)[\s/>]/;
const GRADIENT = /<(?:linear|radial)Gradient[\s/>]/;
const VISIBLE_PATH = /<path(?![^>]*visibility="hidden")/;

/** Throws on input resvg can't turn into plain paths; codecs must already be initialised. */
export function loadArt(
  svg: string,
  idPrefix: string,
  perLetterColors = true,
): Art {
  if (/<(?:\w+:)?text[\s/>]/.test(svg)) {
    throw new Error(
      "The SVG contains a <text> element. Convert the text to outlines (paths) in your editor and try again.",
    );
  }

  const resvg = new Resvg(svg);
  let normalized: string;
  let bbox: { x: number; y: number; width: number; height: number } | undefined;
  try {
    normalized = resvg.toString();
    bbox = resvg.getBBox();
  } finally {
    resvg.free();
  }

  const open = /<svg[^>]*>/.exec(normalized)?.[0] ?? "";
  const viewBox = /viewBox="([^"]+)"/.exec(open)?.[1]?.split(/\s+/).map(Number);
  const [minX = 0, minY = 0, width = 0, height = 0] = viewBox ?? [];
  const inner = normalized.slice(
    normalized.indexOf(open) + open.length,
    normalized.lastIndexOf("</svg>"),
  );
  const defsMatch = /<defs(?:\/>|>([\s\S]*?)<\/defs>)/.exec(inner);
  const defs = (defsMatch?.[1] ?? "").trim();
  const body = inner.replace(defsMatch?.[0] ?? "", "").trim();

  if (!bbox || !VISIBLE_PATH.test(body)) {
    throw new Error("The SVG paints nothing: no visible shape was found.");
  }
  const unsupported = UNSUPPORTED.exec(normalized)?.[1];
  if (unsupported) {
    throw new Error(
      `The SVG uses <${unsupported}>, which is not supported in this version. Flatten it into plain shapes and try again.`,
    );
  }

  const prefix = (s: string) =>
    s
      .replace(/(\sid=")/g, `$1${idPrefix}`)
      .replace(/url\(#/g, `url(#${idPrefix}`)
      .replace(/href="#/g, `href="#${idPrefix}`);

  const moved = minX !== 0 || minY !== 0;
  const paths = perLetterColors ? splitPaths(body, defs) : body;
  return {
    width,
    height,
    box: {
      x: bbox.x - minX,
      y: bbox.y - minY,
      width: bbox.width,
      height: bbox.height,
    },
    defs: prefix(defs),
    body: prefix(
      moved
        ? `<g transform="translate(${-minX} ${-minY})">${paths}</g>`
        : paths,
    ),
    hasGradient: GRADIENT.test(normalized),
  };
}
