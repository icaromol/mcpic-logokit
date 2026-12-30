import { strToU8 } from "fflate";
import { losesDetail } from "./color.ts";
import { compose } from "./compose.ts";
import { toIco } from "./ico.ts";
import { bareIsGood, hasHoles } from "./knockout.ts";
import { loadArt } from "./load.ts";
import { toPdf } from "./pdf.ts";
import { toPng, toWebp } from "./raster.ts";
import {
  type Art,
  DARK_BACKGROUND,
  type Kit,
  type KitFile,
  LAYOUTS,
  type Layout,
  NOPLATE_SCHEMES,
  SCHEMES,
  type Scheme,
} from "./types.ts";

const APP_ICON_SIZES = [180, 192, 400, 512];
const FAVICON_SIZES = [16, 32, 48];
const PREVIEW_WIDTH = 1280;
const PREVIEW_HEIGHT = 640;
const PREVIEW_MARGIN = 120;

/** Codecs must already be initialised. */
export async function buildKit(input: {
  name: string;
  icon: string;
  wordmark?: string;
  withoutLabel?: boolean;
  perLetterColors?: boolean;
}): Promise<Kit> {
  const { name, withoutLabel = true, perLetterColors = true } = input;
  const icon = loadArt(input.icon, "i-", perLetterColors);
  const wordmark = input.wordmark
    ? loadArt(input.wordmark, "w-", perLetterColors)
    : undefined;
  const files: KitFile[] = [];
  const warnings: string[] = [];

  const skipColorPdf = icon.hasGradient || Boolean(wordmark?.hasGradient);
  if (skipColorPdf) {
    warnings.push(
      "The SVG has a gradient, which a PDF here cannot draw: the PDFs of the colour versions were skipped. The white and black PDFs were written.",
    );
  }
  for (const [label, art] of [
    ["icon", icon],
    ["wordmark", wordmark],
  ] as const) {
    if (!art) continue;
    if (hasHoles(art)) {
      const keep = `The ${label} has a label with content on it. White and black keep the label and cut the content out`;
      warnings.push(
        !withoutLabel
          ? `${keep}. The versions without the label were not made: without_label is false.`
          : bareIsGood(art)
            ? `${keep}; white-noplate and black-noplate drop the label and keep the content: check both.`
            : `${keep}. The versions without the label were skipped: the content could not be separated cleanly.`,
      );
    } else if (losesDetail(art)) {
      warnings.push(
        `The ${label} has inner shapes that merge in the white and black versions.`,
      );
    }
  }

  const layouts: readonly Layout[] = wordmark ? LAYOUTS : ["icon"];
  for (const layout of layouts) {
    const drawn =
      layout === "icon"
        ? [icon]
        : layout === "wordmark"
          ? [wordmark]
          : [icon, wordmark];
    const plated = drawn.filter(
      (art): art is Art => art !== undefined && hasHoles(art),
    );
    const bare =
      withoutLabel && plated.length > 0 && plated.every((a) => bareIsGood(a));
    const schemes: readonly Scheme[] = bare
      ? [...SCHEMES, ...NOPLATE_SCHEMES]
      : SCHEMES;
    for (const scheme of schemes) {
      const composed = compose(layout, scheme, name, icon, wordmark);
      const base = `${layout}/${name}-${layout}-${scheme}`;
      files.push(
        { path: `${base}.svg`, data: strToU8(composed.svg) },
        { path: `${base}.png`, data: toPng(composed.svg, composed.width) },
        {
          path: `${base}.webp`,
          data: await toWebp(composed.svg, composed.width),
        },
      );
      if (!(scheme.startsWith("color") && skipColorPdf)) {
        files.push({ path: `${base}.pdf`, data: toPdf(composed.svg) });
      }
    }
  }

  const appIcon = compose("icon", "color-on-dark", name, icon).svg;
  files.push({
    path: "favicon.ico",
    data: toIco(
      FAVICON_SIZES.map((size) => ({ size, png: toPng(appIcon, size) })),
    ),
  });
  for (const size of APP_ICON_SIZES) {
    files.push({ path: `icons/icon-${size}.png`, data: toPng(appIcon, size) });
  }

  const art = compose(
    wordmark ? "horizontal" : "icon",
    "color-dark",
    name,
    icon,
    wordmark,
  );
  const scale = Math.min(
    (PREVIEW_WIDTH - 2 * PREVIEW_MARGIN) / art.width,
    (PREVIEW_HEIGHT - 2 * PREVIEW_MARGIN) / art.height,
  );
  const width = art.width * scale;
  const height = art.height * scale;
  const preview =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PREVIEW_WIDTH} ${PREVIEW_HEIGHT}" width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}">` +
    `<rect width="${PREVIEW_WIDTH}" height="${PREVIEW_HEIGHT}" fill="${DARK_BACKGROUND}"/>` +
    `<g transform="translate(${(PREVIEW_WIDTH - width) / 2} ${(PREVIEW_HEIGHT - height) / 2}) scale(${scale})">${art.svg}</g>` +
    "</svg>";
  files.push({
    path: "social-preview.png",
    data: toPng(preview, PREVIEW_WIDTH),
  });

  return { files, warnings };
}
