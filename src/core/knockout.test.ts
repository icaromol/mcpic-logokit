import { Resvg } from "@resvg/resvg-wasm";
import { beforeAll, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { compose } from "./compose.ts";
import { buildKit } from "./kit.ts";
import { hasHoles } from "./knockout.ts";
import { loadArt } from "./load.ts";
import type { Scheme } from "./types.ts";

const svg = (shapes: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${shapes}</svg>`;
const art = (shapes: string) => loadArt(svg(shapes), "t-");
const disc = '<circle cx="50" cy="50" r="45" fill="#cc0000"/>';
const mark = '<rect x="35" y="35" width="30" height="30" fill="#ffffff"/>';

/** Centre and mid-ring pixels of the icon, as [r, g, b, a]. */
function sample(shapes: string, scheme: Scheme) {
  const { svg } = compose("icon", scheme, "t", art(shapes));
  const { pixels, width } = new Resvg(svg).render();
  const at = (x: number) => {
    const i = (Math.round(width / 2) * width + Math.round(width * x)) * 4;
    return [...pixels.slice(i, i + 4)];
  };
  return { centre: at(0.5), ring: at(0.2) };
}

beforeAll(loadCodecs);

test.each(["white", "black"] as const)(
  "a shape on top is cut out in %s",
  (scheme) => {
    expect(hasHoles(art(disc + mark))).toBe(true);
    const { centre, ring } = sample(disc + mark, scheme);
    expect(centre[3]).toBe(0);
    expect(ring[3]).toBe(255);
  },
);

const frame = `<path fill="#ffffff" fill-rule="evenodd" d="M30 30h40v40h-40ZM40 40h20v20h-20Z"/>`;

test.each(["white-noplate", "black-noplate"] as const)(
  "%s drops the label and keeps the letter with its counter transparent",
  (scheme) => {
    const { svg, width } = compose("icon", scheme, "t", art(disc + frame));
    const { pixels } = new Resvg(svg).render();
    const alpha = (x: number, y: number) =>
      pixels[(Math.round(width * y) * width + Math.round(width * x)) * 4 + 3];
    expect(alpha(0.12, 0.12)).toBe(255);
    expect(alpha(0.2, 0.5)).toBe(255);
    expect(alpha(0.5, 0.5)).toBe(0);
  },
);

test("a logo without a plate is the same in the noplate version", () => {
  expect(compose("icon", "white-noplate", "t", art(disc)).svg).toBe(
    compose("icon", "white", "t", art(disc)).svg,
  );
});

test("the noplate version is centred and padded by what it draws", () => {
  const { svg, width, height } = compose(
    "icon",
    "white-noplate",
    "t",
    art(disc + mark),
  );
  const { pixels } = new Resvg(svg).render();
  let [x0, x1] = [width, 0];
  for (let i = 3; i < pixels.length; i += 4) {
    if ((pixels[i] ?? 0) < 128) continue;
    const x = (i >> 2) % width;
    [x0, x1] = [Math.min(x0, x), Math.max(x1, x + 1)];
  }
  expect((x1 - x0) / width).toBeCloseTo(0.8, 1);
  expect((x0 + x1) / 2 / width).toBeCloseTo(0.5, 2);
  expect(height).toBe(width);
});

test("the kit has the noplate versions only when there is a plate", async () => {
  const names = async (shapes: string) =>
    (await buildKit({ name: "t", icon: svg(shapes) })).files
      .map((f) => f.path)
      .filter((path) => path.includes("noplate"))
      .sort();
  expect(await names(disc + mark)).toEqual(
    ["black", "white"].flatMap((tone) =>
      ["pdf", "png", "svg", "webp"].map(
        (ext) => `icon/t-icon-${tone}-noplate.${ext}`,
      ),
    ),
  );
  expect(await names(disc)).toEqual([]);
});

test("a shape of the same colour on top is not a hole", () => {
  expect(hasHoles(art(disc + mark.replace("#ffffff", "#cc0000")))).toBe(false);
});

test("white on a red disc stays white on a light page", () => {
  expect(sample(disc + mark, "color-light").centre).toEqual([
    255, 255, 255, 255,
  ]);
});

test("a dark box that carries the logo stays dark on a dark page", () => {
  const box = disc.replace("#cc0000", "#000000");
  const { centre, ring } = sample(box + mark, "color-dark");
  expect(ring).toEqual([0, 0, 0, 255]);
  expect(centre).toEqual([255, 255, 255, 255]);
});

test("a dark shape alone on a dark page is lightened", () => {
  const { centre } = sample(disc.replace("#cc0000", "#000000"), "color-dark");
  expect(centre).toEqual([255, 255, 255, 255]);
});
