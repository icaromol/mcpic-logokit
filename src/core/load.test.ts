import { readFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-wasm";
import { beforeAll, describe, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { loadArt } from "./load.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8");

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

beforeAll(loadCodecs);

describe("loadArt", () => {
  test("flattens an editor export into paths", () => {
    const art = loadArt(fixture("editor-export.svg"), "a-");
    expect(art.width).toBe(120);
    expect(art.height).toBe(120);
    expect(art.box).toEqual({ x: 8, y: 8, width: 104, height: 104 });
    expect(art.hasGradient).toBe(false);
    expect(art.defs).toContain('<clipPath id="a-clip">');
    expect(art.body).toContain('clip-path="url(#a-clip)"');
    expect(art.body).not.toMatch(/<(use|style|circle|rect)[\s/>]/);
    expect(art.body).toContain("<path");
  });

  test("keeps a gradient and flags it", () => {
    const art = loadArt(fixture("gradient.svg"), "g-");
    expect(art.hasGradient).toBe(true);
    expect(art.defs).toContain('<linearGradient id="g-g"');
    expect(art.body).toContain('fill="url(#g-g)"');
    expect(art.box).toEqual({ x: 4, y: 4, width: 56, height: 56 });
  });

  test("uses the viewBox size, not the width and height attributes", () => {
    const icon = loadArt(fixture("mcpic-icon.svg"), "i-");
    expect(icon).toMatchObject({ width: 16, height: 15, defs: "" });
    expect(icon.box).toEqual({ x: 0, y: 0, width: 16, height: 15 });
    expect(icon.hasGradient).toBe(false);

    const wordmark = loadArt(fixture("mcpic-wordmark.svg"), "w-");
    expect(wordmark).toMatchObject({ width: 25, height: 9, defs: "" });
    expect(wordmark.box).toEqual({ x: 0, y: 0, width: 25, height: 9 });
  });

  test("includes the stroke in the painted box", () => {
    const art = loadArt(
      `<svg ${NS} viewBox="0 0 10 10"><rect width="5" height="5" fill="none" stroke="red" stroke-width="2"/></svg>`,
      "s-",
    );
    expect(art.box).toEqual({ x: -1, y: -1, width: 7, height: 7 });
  });

  test("moves a viewBox with an offset origin to 0 0", () => {
    const art = loadArt(
      `<svg ${NS} viewBox="5 5 10 10"><rect x="6" y="7" width="3" height="2"/></svg>`,
      "o-",
    );
    expect(art).toMatchObject({ width: 10, height: 10 });
    expect(art.box).toEqual({ x: 1, y: 2, width: 3, height: 2 });
    expect(art.body).toContain('<g transform="translate(-5 -5)">');
  });

  test("prefixes ids and references so two arts share a document", () => {
    const a = loadArt(fixture("editor-export.svg"), "a-");
    const b = loadArt(fixture("editor-export.svg"), "b-");
    expect(a.defs).not.toBe(b.defs);
    const ids = (s: string) =>
      [...s.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]);
    const refs = (s: string) =>
      [...s.matchAll(/url\(#([^)]*)\)/g)].map((m) => m[1]);
    expect(ids(a.defs)).toEqual(["a-clip"]);
    expect(refs(a.body)).toEqual(["a-clip"]);
    expect(ids(b.defs)).toEqual(["b-clip"]);
    expect(refs(b.body)).toEqual(["b-clip"]);
  });

  test("normalised output renders", () => {
    const art = loadArt(fixture("gradient.svg"), "r-");
    const svg = `<svg ${NS} viewBox="0 0 ${art.width} ${art.height}"><defs>${art.defs}</defs>${art.body}</svg>`;
    expect(new Resvg(svg).render().asPng().length).toBeGreaterThan(0);
  });

  describe("refuses", () => {
    test("live text", () => {
      expect(() => loadArt(fixture("live-text.svg"), "t-")).toThrow(
        /<text>.*outlines/,
      );
    });

    test("an SVG that paints nothing", () => {
      expect(() =>
        loadArt(`<svg ${NS} viewBox="0 0 10 10"></svg>`, "e-"),
      ).toThrow(/paints nothing/);
      expect(() =>
        loadArt(
          `<svg ${NS} viewBox="0 0 10 10"><rect width="5" height="5" fill="none"/></svg>`,
          "e-",
        ),
      ).toThrow(/paints nothing/);
    });

    test.each([
      ["image", `<image href="${PNG}" width="5" height="5"/>`],
      [
        "pattern",
        `<defs><pattern id="p" width="2" height="2" patternUnits="userSpaceOnUse"><rect width="1" height="1"/></pattern></defs><rect width="5" height="5" fill="url(#p)"/>`,
      ],
      [
        "mask",
        `<defs><mask id="m"><rect width="5" height="5" fill="white"/></mask></defs><rect width="9" height="9" mask="url(#m)"/>`,
      ],
      [
        "filter",
        `<defs><filter id="f"><feGaussianBlur stdDeviation="1"/></filter></defs><rect width="5" height="5" filter="url(#f)"/>`,
      ],
    ])("<%s>", (name, content) => {
      const svg = `<svg ${NS} viewBox="0 0 10 10"><rect width="2" height="2"/>${content}</svg>`;
      expect(() => loadArt(svg, "u-")).toThrow(
        new RegExp(`<${name}>.*not supported`),
      );
    });
  });
});
