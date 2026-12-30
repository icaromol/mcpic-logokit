import { Resvg } from "@resvg/resvg-wasm";
import { beforeAll, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { contrast, recolor } from "./color.ts";
import { compose } from "./compose.ts";
import { loadArt } from "./load.ts";
import { DARK_BACKGROUND, type Scheme } from "./types.ts";

const BLUE = "#2e5dc9";
const NAVY = "#141f4d";

const art = (shapes: string) =>
  loadArt(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${shapes}</svg>`,
    "t-",
  );
const rect = (x: number, y: number, w: number, h: number) =>
  `M${x} ${y}h${w}v${h}h${-w}Z`;
const path = (d: string, fill: string) =>
  `<path fill="${fill}" fill-rule="evenodd" d="${d}"/>`;

// A badge with a dark mask on it: the eyes are see-through holes in both, and a dark mouth sits below.
const eyes = rect(33, 34, 10, 8) + rect(57, 34, 10, 8);
const badge =
  path(rect(10, 10, 80, 80) + eyes, BLUE) +
  path(rect(24, 26, 52, 28) + eyes, NAVY) +
  path(rect(40, 66, 20, 8), NAVY);

const paints = (shapes: string, scheme: Scheme) =>
  [...recolor(art(shapes), scheme).body.matchAll(/ fill="([^"]+)"/g)].map(
    (m) => m[1] as string,
  );

beforeAll(loadCodecs);

test.each(["white", "black"] as const)(
  "%s cuts the mask out of the badge and keeps its eyes",
  (scheme) => {
    const { svg, width } = compose("icon", scheme, "t", art(badge));
    const { pixels } = new Resvg(svg).render();
    // Picture coordinates: the 80 units of the badge fill 80% of the square icon.
    const alpha = (x: number, y: number) =>
      pixels[
        (Math.round((width * y) / 100) * width +
          Math.round((width * x) / 100)) *
          4 +
          3
      ];
    expect(alpha(15, 50)).toBe(255);
    expect(alpha(50, 30)).toBe(0);
    expect(alpha(38, 38)).toBe(255);
    expect(alpha(62, 38)).toBe(255);
    expect(alpha(50, 70)).toBe(0);
  },
);

const circle = (x: number) => `M${x - 5} 40a5 5 0 1 0 10 0a5 5 0 1 0 -10 0Z`;

// Light and medium masks: the rim of an eye, where both shapes end, blends far from the mask's own colour.
test.each(
  ["#7a1f2b", "#ff5a5f", "#ffd23f", "#ffffff"].flatMap((color) =>
    (["white", "black"] as const).map((scheme) => ({ color, scheme })),
  ),
)(
  "$scheme cuts a $color mask with round eyes out of the badge",
  ({ color, scheme }) => {
    const holes = circle(38) + circle(62);
    const { svg, width } = compose(
      "icon",
      scheme,
      "t",
      art(
        path(rect(10, 10, 80, 80) + holes, BLUE) +
          path(rect(24, 26, 52, 28) + holes, color),
      ),
    );
    const { pixels } = new Resvg(svg).render();
    const alpha = (x: number, y: number) =>
      pixels[
        (Math.round((width * y) / 100) * width +
          Math.round((width * x) / 100)) *
          4 +
          3
      ];
    expect(alpha(15, 50)).toBe(255);
    expect(alpha(50, 40)).toBe(0);
    expect(alpha(38, 40)).toBe(255);
    expect(alpha(62, 40)).toBe(255);
  },
);

test.each(["color-dark", "color-on-dark"] as const)(
  "%s turns the dark ink on the badge light",
  (scheme) => {
    const [plate, mask, mouth] = paints(badge, scheme);
    expect(plate).toBe(BLUE);
    for (const ink of [mask, mouth] as string[]) {
      expect(contrast(ink, BLUE)).toBeGreaterThanOrEqual(3);
    }
  },
);

test("color-light keeps the badge as drawn", () => {
  expect(paints(badge, "color-light")).toEqual([BLUE, NAVY, NAVY]);
});

test("dark ink on the page turns light, apart from the colour beside it", () => {
  const word =
    path(rect(5, 40, 40, 20), NAVY) + path(rect(55, 40, 40, 20), BLUE);
  const [ink, blue] = paints(word, "color-dark") as [string, string];
  expect(blue).toBe(BLUE);
  expect(contrast(ink, DARK_BACKGROUND)).toBeGreaterThanOrEqual(7);
});

test("dark ink that reads somewhere on the logo is left alone everywhere", () => {
  // The same ink on a light panel (readable) and on the blue plate (not readable).
  const panel =
    path(rect(10, 10, 80, 80), BLUE) +
    path(rect(20, 20, 60, 30), "#ffffff") +
    path(rect(30, 28, 40, 14), NAVY) +
    path(rect(40, 66, 20, 8), NAVY);
  expect(paints(panel, "color-dark")).toEqual([BLUE, "#ffffff", NAVY, NAVY]);
});
