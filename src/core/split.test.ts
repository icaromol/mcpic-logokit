import { Resvg } from "@resvg/resvg-wasm";
import { beforeAll, describe, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { loadArt } from "./load.ts";
import { splitPaths } from "./split.ts";

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const square = (x: number, y: number, size: number, reverse = false) =>
  reverse
    ? `M ${x} ${y} L ${x} ${y + size} L ${x + size} ${y + size} L ${x + size} ${y} Z`
    : `M ${x} ${y} L ${x + size} ${y} L ${x + size} ${y + size} L ${x} ${y + size} Z`;
const path = (d: string, attrs = "") => `<path ${attrs} d="${d}"/>`;
const ds = (body: string) =>
  [...body.matchAll(/\sd="([^"]*)"/g)].map((m) => m[1]);
const alpha = (svg: string) =>
  new Resvg(svg).render().pixels.filter((_, i) => i % 4 === 3);

beforeAll(loadCodecs);

describe("splitPaths", () => {
  test("leaves a single contour alone", () => {
    const tag = path(square(0, 0, 10), 'fill="#fff"');
    expect(splitPaths(tag)).toBe(tag);
  });

  test("separates contours that do not touch", () => {
    const body = path(`${square(0, 0, 10)} ${square(20, 0, 10)}`, 'id="a"');
    const out = splitPaths(body);
    expect(ds(out)).toEqual([square(0, 0, 10), square(20, 0, 10)]);
    expect(out.match(/\sid="a"/g)).toHaveLength(1);
  });

  test("keeps a hole with its outer contour (even-odd)", () => {
    const body = path(
      `${square(0, 0, 10)} ${square(2, 2, 4)} ${square(20, 0, 10)}`,
      'fill-rule="evenodd"',
    );
    expect(ds(splitPaths(body))).toEqual([
      `${square(0, 0, 10)} ${square(2, 2, 4)}`,
      square(20, 0, 10),
    ]);
  });

  test("keeps a hole with its outer contour (non-zero, opposite direction)", () => {
    const body = path(
      `${square(0, 0, 10)} ${square(2, 2, 4, true)} ${square(20, 0, 10)}`,
    );
    expect(ds(splitPaths(body))).toEqual([
      `${square(0, 0, 10)} ${square(2, 2, 4, true)}`,
      square(20, 0, 10),
    ]);
  });

  test("an island inside a hole is its own piece", () => {
    const body = path(
      `${square(0, 0, 20)} ${square(2, 2, 16)} ${square(8, 8, 4)}`,
      'fill-rule="evenodd"',
    );
    expect(ds(splitPaths(body))).toEqual([
      `${square(0, 0, 20)} ${square(2, 2, 16)}`,
      square(8, 8, 4),
    ]);
  });

  test("a same-direction contour inside is not a hole (non-zero)", () => {
    const body = path(`${square(0, 0, 10)} ${square(2, 2, 4)}`);
    expect(ds(splitPaths(body))).toEqual([square(0, 0, 10), square(2, 2, 4)]);
  });

  test("keeps the other attributes of every piece", () => {
    const body = path(
      `${square(0, 0, 10)} ${square(20, 0, 10)}`,
      'fill="url(#g)" transform="matrix(1 0 0 1 3 4)" clip-path="url(#c)" stroke="#000"',
    );
    const out = splitPaths(body).match(/<path[^>]*>/g) ?? [];
    expect(out).toHaveLength(2);
    for (const tag of out) {
      expect(tag).toContain('fill="url(#g)"');
      expect(tag).toContain('transform="matrix(1 0 0 1 3 4)"');
      expect(tag).toContain('clip-path="url(#c)"');
      expect(tag).toContain('stroke="#000"');
    }
  });

  test("handles curves", () => {
    const circle = (cx: number, r: number) =>
      `M ${cx - r} 0 C ${cx - r} ${-r} ${cx + r} ${-r} ${cx + r} 0 C ${cx + r} ${r} ${cx - r} ${r} ${cx - r} 0 Z`;
    const body = path(
      `${circle(10, 10)} ${circle(10, 3)}`,
      'fill-rule="evenodd"',
    );
    expect(ds(splitPaths(body))).toEqual([
      `${circle(10, 10)} ${circle(10, 3)}`,
    ]);
  });
});

describe("loadArt", () => {
  test("splits a path into its pieces without changing the picture", () => {
    const svg = `<svg ${NS} viewBox="0 0 40 20"><path fill-rule="evenodd" fill="#123456" d="${square(0, 0, 10)} ${square(2, 2, 4)} ${square(20, 0, 10)}"/></svg>`;
    const art = loadArt(svg, "p-");
    expect(art.body.match(/<path/g)).toHaveLength(2);
    const draw = (body: string) =>
      alpha(`<svg ${NS} viewBox="0 0 40 20">${body}</svg>`);
    expect(draw(art.body)).toEqual(alpha(svg));
  });
});
