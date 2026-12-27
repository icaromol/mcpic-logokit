import { recolor } from "./color.ts";
import {
  type Art,
  type Box,
  type Composed,
  DARK_BACKGROUND,
  type Layout,
  type Scheme,
} from "./types.ts";

const LONGEST_SIDE = 1024;
const ICON_PADDING = 0.1;
const WORDMARK_PADDING = 0.2;
const HORIZONTAL_WORDMARK_HEIGHT = 0.6;
const HORIZONTAL_GAP = 0.25;
const STACKED_WORDMARK_WIDTH = 1.2;
const STACKED_GAP = 0.2;
const LOCKUP_PADDING = 0.15;

type Placed = { art: Art; x: number; y: number; scale: number };

const num = (n: number) => String(Math.round(n * 10_000) / 10_000);

const escapeXml = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function place(art: Art, target: Box): Placed {
  const scale = target.width / art.box.width;
  return {
    art,
    scale,
    x: target.x - art.box.x * scale,
    y: target.y - art.box.y * scale,
  };
}

function arrange(
  layout: Layout,
  icon: Art,
  wordmark: Art | undefined,
): { width: number; height: number; placed: Placed[] } {
  if (layout === "icon") {
    const side =
      Math.max(icon.box.width, icon.box.height) / (1 - 2 * ICON_PADDING);
    return {
      width: side,
      height: side,
      placed: [
        {
          art: icon,
          scale: 1,
          x: (side - icon.box.width) / 2 - icon.box.x,
          y: (side - icon.box.height) / 2 - icon.box.y,
        },
      ],
    };
  }

  if (!wordmark) {
    throw new Error(
      `The ${layout} layout needs a wordmark, and none was given.`,
    );
  }

  if (layout === "wordmark") {
    const pad = wordmark.box.height * WORDMARK_PADDING;
    return {
      width: wordmark.box.width + 2 * pad,
      height: wordmark.box.height + 2 * pad,
      placed: [
        place(wordmark, {
          x: pad,
          y: pad,
          width: wordmark.box.width,
          height: wordmark.box.height,
        }),
      ],
    };
  }

  const { width: iw, height: ih } = icon.box;
  if (layout === "horizontal") {
    const wh = ih * HORIZONTAL_WORDMARK_HEIGHT;
    const ww = (wordmark.box.width / wordmark.box.height) * wh;
    const gap = ih * HORIZONTAL_GAP;
    const pad = ih * LOCKUP_PADDING;
    return {
      width: iw + gap + ww + 2 * pad,
      height: ih + 2 * pad,
      placed: [
        place(icon, { x: pad, y: pad, width: iw, height: ih }),
        place(wordmark, {
          x: pad + iw + gap,
          y: pad + (ih - wh) / 2,
          width: ww,
          height: wh,
        }),
      ],
    };
  }

  const ww = iw * STACKED_WORDMARK_WIDTH;
  const wh = (wordmark.box.height / wordmark.box.width) * ww;
  const gap = ih * STACKED_GAP;
  const width = Math.max(iw, ww);
  const pad = ih * LOCKUP_PADDING;
  return {
    width: width + 2 * pad,
    height: ih + gap + wh + 2 * pad,
    placed: [
      place(icon, { x: pad + (width - iw) / 2, y: pad, width: iw, height: ih }),
      place(wordmark, {
        x: pad + (width - ww) / 2,
        y: pad + ih + gap,
        width: ww,
        height: wh,
      }),
    ],
  };
}

export function compose(
  layout: Layout,
  scheme: Scheme,
  title: string,
  icon: Art,
  wordmark?: Art,
): Composed {
  const { width, height, placed } = arrange(
    layout,
    recolor(icon, scheme),
    wordmark && recolor(wordmark, scheme),
  );

  const k = LONGEST_SIDE / Math.max(width, height);
  const outWidth = Math.round(width * k);
  const outHeight = Math.round(height * k);
  const defs = placed
    .map((p) => p.art.defs)
    .filter(Boolean)
    .join("");
  // The viewBox takes the ratio of the rounded size, or a sub-pixel strip stays unpainted.
  const viewWidth = outWidth / k;
  const viewHeight = outHeight / k;
  const background =
    scheme === "color-on-dark"
      ? `<rect width="${num(viewWidth)}" height="${num(viewHeight)}" fill="${DARK_BACKGROUND}"/>`
      : "";
  const bodies = placed
    .map(
      (p) =>
        `<g transform="translate(${num(p.x)} ${num(p.y)}) scale(${num(p.scale)})">${p.art.body}</g>`,
    )
    .join("");

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(viewWidth)} ${num(viewHeight)}" width="${outWidth}" height="${outHeight}">` +
    `<title>${escapeXml(title)}</title>` +
    (defs ? `<defs>${defs}</defs>` : "") +
    background +
    bodies +
    "</svg>";
  return { svg, width: outWidth, height: outHeight };
}
