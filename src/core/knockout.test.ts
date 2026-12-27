import { Resvg } from "@resvg/resvg-wasm";
import { beforeAll, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { compose } from "./compose.ts";
import { hasHoles } from "./knockout.ts";
import { loadArt } from "./load.ts";
import type { Scheme } from "./types.ts";

const art = (shapes: string) =>
  loadArt(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${shapes}</svg>`,
    "t-",
  );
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
