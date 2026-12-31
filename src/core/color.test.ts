import { readFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-wasm";
import { beforeAll, describe, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { contrast, losesDetail, recolor } from "./color.ts";
import { loadArt } from "./load.ts";
import { DARK_BACKGROUND, SCHEMES } from "./types.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8");

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const art = (content: string) =>
  loadArt(`<svg ${NS} viewBox="0 0 10 10">${content}</svg>`, "t-");
const allPaints = (s: string) =>
  [...s.matchAll(/\s(?:fill|stroke|stop-color)="([^"]+)"/g)].map((m) => m[1]);
const paints = (s: string) => allPaints(s).filter((p) => p !== "none");

beforeAll(loadCodecs);

describe("contrast", () => {
  test("is the WCAG ratio", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#777777")).toBe(1);
    expect(contrast("#ff0000", "#ffffff")).toBeCloseTo(4, 1);
  });
});

describe("recolor", () => {
  test.each([
    ["white", "#ffffff"],
    ["black", "#000000"],
  ] as const)("%s paints everything %s and drops gradients", (scheme, mono) => {
    const out = recolor(loadArt(fixture("gradient.svg"), "g-"), scheme);
    expect(out.hasGradient).toBe(false);
    expect(out.defs).not.toMatch(/Gradient/);
    expect(out.body).not.toContain("url(#g-g)");
    expect(new Set(paints(out.body))).toEqual(new Set([mono]));
  });

  test("mono keeps none and strokes", () => {
    const out = recolor(
      art(
        `<rect width="5" height="5" fill="none" stroke="#ff0000" stroke-width="1"/>`,
      ),
      "white",
    );
    expect(allPaints(out.body)).toContain("none");
    expect(paints(out.body)).toContain("#ffffff");
    expect(paints(out.body)).not.toContain("#ff0000");
  });

  test("mono paints a shape that relies on the default fill", () => {
    const out = recolor(art(`<rect width="5" height="5"/>`), "white");
    expect(new Set(paints(out.body))).toEqual(new Set(["#ffffff"]));
  });

  test("color-light darkens what is under 3:1 on white", () => {
    const out = recolor(
      art(
        `<rect x="0" width="2" height="5" fill="#eeeeee"/><rect x="3" width="2" height="5" fill="#ffee88"/><rect x="6" width="2" height="5" fill="#0044cc"/>`,
      ),
      "color-light",
    );
    const [neutral, yellow, blue] = paints(out.body) as string[];
    expect(neutral).toBe("#0f1115");
    expect(yellow).not.toBe("#ffee88");
    expect(contrast(yellow as string, "#ffffff")).toBeGreaterThanOrEqual(3);
    expect(yellow).toMatch(/^#(?:[a-f0-9]{2}){3}$/);
    expect(Number.parseInt((yellow as string).slice(1, 3), 16)).toBeGreaterThan(
      Number.parseInt((yellow as string).slice(5, 7), 16),
    );
    expect(blue).toBe("#0044cc");
  });

  test.each(["color-dark", "color-on-dark"] as const)(
    "%s lightens what is under 3:1 on the dark background",
    (scheme) => {
      const out = recolor(
        art(
          `<rect x="0" width="2" height="5" fill="#222222"/><rect x="3" width="2" height="5" fill="#003366"/><rect x="6" width="2" height="5" fill="#ffee88"/>`,
        ),
        scheme,
      );
      const [neutral, blue, yellow] = paints(out.body) as string[];
      expect(neutral).toBe("#ffffff");
      expect(blue).not.toBe("#003366");
      expect(contrast(blue as string, DARK_BACKGROUND)).toBeGreaterThanOrEqual(
        3,
      );
      expect(Number.parseInt((blue as string).slice(5, 7), 16)).toBeGreaterThan(
        Number.parseInt((blue as string).slice(1, 3), 16),
      );
      expect(yellow).toBe("#ffee88");
    },
  );

  test("recolors gradient stops and keeps the gradient", () => {
    const out = recolor(loadArt(fixture("gradient.svg"), "g-"), "color-dark");
    expect(out.hasGradient).toBe(true);
    expect(out.body).toContain("url(#g-g)");
    for (const paint of paints(out.defs)) {
      expect(contrast(paint as string, DARK_BACKGROUND)).toBeGreaterThanOrEqual(
        3,
      );
    }
  });

  test.each(SCHEMES)("%s leaves the input untouched", (scheme) => {
    const input = loadArt(fixture("gradient.svg"), "g-");
    const copy = structuredClone(input);
    recolor(input, scheme);
    expect(input).toEqual(copy);
  });
});

describe("losesDetail", () => {
  test("is false for a single shape", () => {
    expect(
      losesDetail(art(`<circle cx="5" cy="5" r="4" fill="#ff0000"/>`)),
    ).toBe(false);
  });

  test("is false for a smooth gradient", () => {
    expect(losesDetail(loadArt(fixture("gradient.svg"), "g-"))).toBe(false);
  });

  test("is true for inner shapes in another colour", () => {
    expect(
      losesDetail(
        art(
          `<rect width="10" height="10" fill="#000000"/><circle cx="5" cy="5" r="3" fill="#ffffff"/>`,
        ),
      ),
    ).toBe(true);
  });

  test("is false for the same shapes in one colour", () => {
    expect(
      losesDetail(
        recolor(
          art(
            `<rect width="10" height="10" fill="#000000"/><circle cx="5" cy="5" r="3" fill="#ffffff"/>`,
          ),
          "white",
        ),
      ),
    ).toBe(false);
  });
});

test("an off-white counts as neutral on the light background", () => {
  const art = {
    width: 1,
    height: 1,
    box: { x: 0, y: 0, width: 1, height: 1 },
    defs: "",
    body: '<path fill="#eceef2"/>',
    hasGradient: false,
  };
  expect(recolor(art, "color-light").body).toContain('fill="#0f1115"');
});

test.each(["", ' id="g-page"'])(
  "a gradient shared by a shape on a label and one on the page is adjusted only for the page%s",
  (baseId) => {
    const input = loadArt(
      `<svg ${NS} viewBox="0 0 100 100"><defs><linearGradient id="g"><stop stop-color="#ffffff"/><stop offset="1" stop-color="#f0f0f0"/></linearGradient></defs><rect${baseId} x="5" y="10" width="70" height="80" fill="#54672d"/><rect x="25" y="35" width="30" height="30" fill="url(#g)"/><rect x="80" y="40" width="15" height="15" fill="url(#g)"/></svg>`,
      "t-",
    );
    const out = recolor(input, "color-light");
    const { pixels, width } = new Resvg(
      `<svg ${NS} viewBox="0 0 100 100" width="100"><defs>${out.defs}</defs>${out.body}</svg>`,
    ).render();
    const red = (x: number, y: number) => pixels[(y * width + x) * 4] ?? 0;
    expect(red(40, 50)).toBeGreaterThan(230);
    expect(red(87, 47)).toBeLessThan(80);
    expect(pixels[(47 * width + 87) * 4 + 3]).toBe(255);
  },
);

test.each([
  ["fill", "stroke"],
  ["stroke", "fill"],
])(
  "a dark %2$s stays readable against the gradient %1$s of the same shape",
  (gradient, ink) => {
    const input = loadArt(
      `<svg ${NS} viewBox="0 0 100 100"><defs><linearGradient id="g"><stop stop-color="#ffffff"/><stop offset="1" stop-color="#ffd400"/></linearGradient></defs><path d="M12 12H88V88H12Z" ${gradient}="url(#g)" ${ink}="#141f4d" stroke-width="4"/></svg>`,
      "t-",
    );
    const { body } = recolor(input, "color-dark");
    const out = new RegExp(` ${ink}="(#[0-9a-f]{6})"`).exec(body)?.[1] ?? "";
    expect(contrast(out, DARK_BACKGROUND)).toBeGreaterThanOrEqual(3);
    for (const stop of ["#ffffff", "#ffd400"])
      expect(contrast(out, stop)).toBeGreaterThanOrEqual(3);
  },
);

// Neither tone reaches 3:1 against both stops: the one with the better worst contrast wins.
test.each([
  ["#999999", "#3955cb"],
  ["#7c7c7c", "#b2bdeb"],
])("a dark outline on a white to %s gradient turns %s", (stop, expected) => {
  const input = loadArt(
    `<svg ${NS} viewBox="0 0 100 100"><defs><linearGradient id="g"><stop stop-color="#ffffff"/><stop offset="1" stop-color="${stop}"/></linearGradient></defs><path d="M12 12H88V88H12Z" fill="url(#g)" stroke="#141f4d" stroke-width="4"/></svg>`,
    "t-",
  );
  const { body } = recolor(input, "color-dark");
  expect(body).toContain(`stroke="${expected}"`);
});
