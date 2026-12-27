import { readFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-wasm";
import { beforeAll, describe, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { compose } from "./compose.ts";
import { loadArt } from "./load.ts";
import { DARK_BACKGROUND, LAYOUTS, SCHEMES } from "./types.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8");

const NS = 'xmlns="http://www.w3.org/2000/svg"';

let icon: ReturnType<typeof loadArt>;
let wordmark: ReturnType<typeof loadArt>;
let gradient: ReturnType<typeof loadArt>;

beforeAll(async () => {
  await loadCodecs();
  icon = loadArt(fixture("mcpic-icon.svg"), "i-");
  wordmark = loadArt(fixture("mcpic-wordmark.svg"), "w-");
  gradient = loadArt(fixture("gradient.svg"), "g-");
});

const viewBox = (svg: string) =>
  (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "").split(" ").map(Number);

describe("compose", () => {
  test.each(
    LAYOUTS.flatMap((layout) =>
      SCHEMES.map((scheme) => [layout, scheme] as const),
    ),
  )("%s in %s is a clean SVG that renders at 1024", (layout, scheme) => {
    const out = compose(layout, scheme, "mcpic", icon, wordmark);
    expect(out.svg).toMatch(
      /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="[^"]+" width="\d+" height="\d+"><title>mcpic<\/title>/,
    );
    expect(out.svg).not.toMatch(/<style|\sstyle="/);
    expect(Math.max(out.width, out.height)).toBe(1024);
    const [, , w = 0, h = 0] = viewBox(out.svg);
    expect(w / h).toBeCloseTo(out.width / out.height, 4);
    const rendered = new Resvg(out.svg).render();
    expect([rendered.width, rendered.height]).toEqual([out.width, out.height]);
  });

  test("icon is a square with 10% padding", () => {
    const out = compose("icon", "color-dark", "t", icon);
    const [, , w, h] = viewBox(out.svg);
    expect(w).toBe(h);
    expect(out.width).toBe(1024);
    expect(out.height).toBe(1024);
    expect(16 / (w as number)).toBeCloseTo(0.8, 3);
  });

  test("wordmark has padding of 20% of its height", () => {
    const out = compose("wordmark", "color-dark", "t", icon, wordmark);
    const [, , w, h] = viewBox(out.svg);
    expect(w).toBeCloseTo(25 + 2 * 1.8, 1);
    expect(h).toBeCloseTo(9 + 2 * 1.8, 1);
    expect(out.width).toBe(1024);
  });

  test("horizontal sizes the wordmark at 0.6 of the icon and centres it", () => {
    const out = compose("horizontal", "color-dark", "t", icon, wordmark);
    const [, , w, h] = viewBox(out.svg);
    const scale = (0.6 * 15) / 9;
    const pad = 0.15 * 15;
    expect(h).toBeCloseTo(15 + 2 * pad, 1);
    expect(w).toBeCloseTo(16 + 0.25 * 15 + 25 * scale + 2 * pad, 1);
    expect(out.svg).toContain(
      `translate(${pad + 16 + 0.25 * 15} ${pad + (15 - 9 * scale) / 2}) scale(${scale})`,
    );
  });

  test("stacked sizes the wordmark at 1.2 of the icon width and centres it", () => {
    const out = compose("stacked", "color-dark", "t", icon, wordmark);
    const [, , w, h] = viewBox(out.svg);
    const scale = (1.2 * 16) / 25;
    const pad = 0.15 * 15;
    expect(w).toBeCloseTo(19.2 + 2 * pad, 1);
    expect(h).toBeCloseTo(15 + 0.2 * 15 + 9 * scale + 2 * pad, 1);
    expect(out.svg).toContain(`translate(${pad + 1.6} ${pad}) scale(1)`);
    expect(out.svg).toContain(
      `translate(${pad} ${pad + 15 + 3}) scale(${scale})`,
    );
  });

  test.each(["wordmark", "horizontal", "stacked"] as const)(
    "%s throws without a wordmark",
    (layout) => {
      expect(() => compose(layout, "white", "t", icon)).toThrow(/wordmark/);
    },
  );

  test("icon needs no wordmark and ignores one", () => {
    expect(compose("icon", "white", "t", icon).svg).toBe(
      compose("icon", "white", "t", icon, wordmark).svg,
    );
  });

  test("color-on-dark adds the background behind everything", () => {
    const dark = compose(
      "horizontal",
      "color-on-dark",
      "t",
      icon,
      wordmark,
    ).svg;
    expect(dark).toMatch(
      new RegExp(
        `</title><rect width="[\\d.]+" height="[\\d.]+" fill="${DARK_BACKGROUND}"/><g `,
      ),
    );
    const [, , w, h] = viewBox(dark);
    expect(dark).toContain(`<rect width="${w}" height="${h}"`);
    expect(
      compose("horizontal", "color-dark", "t", icon, wordmark).svg,
    ).not.toContain("<rect");
  });

  test("escapes the title", () => {
    const out = compose("icon", "white", `a & <b> "c"`, icon).svg;
    expect(out).toContain("<title>a &amp; &lt;b&gt; &quot;c&quot;</title>");
  });

  test("emits one <defs> with both arts' ids", () => {
    const withClip = loadArt(fixture("editor-export.svg"), "e-");
    const out = compose(
      "horizontal",
      "color-light",
      "t",
      withClip,
      gradient,
    ).svg;
    expect(out.match(/<defs>/g)).toHaveLength(1);
    expect(out).toContain('id="e-clip"');
    expect(out).toContain('id="g-g"');
    expect(new Resvg(out).render().asPng().length).toBeGreaterThan(0);
  });

  test("no <defs> when there is nothing to define", () => {
    expect(compose("icon", "white", "t", icon).svg).not.toContain("<defs");
    expect(compose("icon", "white", "t", gradient).svg).not.toContain("<defs");
  });

  test("places by the painted box, not the viewBox", () => {
    const offset = loadArt(
      `<svg ${NS} viewBox="0 0 100 100"><rect x="40" y="30" width="20" height="40"/></svg>`,
      "o-",
    );
    const out = compose("icon", "black", "t", offset);
    const [, , side] = viewBox(out.svg);
    expect(side).toBeCloseTo(40 / 0.8, 3);
    expect(out.svg).toContain("translate(-25 -25) scale(1)");
  });
});
