import { Resvg } from "@resvg/resvg-wasm";
import { beforeAll, describe, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { findRegions } from "./regions.ts";

const SIZE = 256;
const rect = (x: number, y: number, w: number, h: number) =>
  `M${x} ${y}h${w}v${h}h${-w}Z`;
const path = (d: string, fill: string) =>
  `<path fill="${fill}" fill-rule="evenodd" d="${d}"/>`;

/** Depth at picture coordinates (0..100) of the shapes drawn on a 100 x 100 canvas. */
function depths(shapes: string) {
  const resvg = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${shapes}</svg>`,
    { fitTo: { mode: "width", value: SIZE } },
  );
  const image = resvg.render();
  const { depth, plate } = findRegions(image.pixels, image.width, image.height);
  image.free();
  resvg.free();
  const at = ([x, y]: [number, number]) =>
    depth[Math.floor((y * SIZE) / 100) * SIZE + Math.floor((x * SIZE) / 100)];
  return {
    label: at([20, 20]),
    letter: at([35, 50]),
    counter: at([50, 45]),
    plated: plate.some(Boolean),
  };
}

/** Plate flag at picture coordinates, in the order of `points`. */
function plated(shapes: string, ...points: [number, number][]) {
  const resvg = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${shapes}</svg>`,
    { fitTo: { mode: "width", value: SIZE } },
  );
  const image = resvg.render();
  const { plate } = findRegions(image.pixels, image.width, image.height);
  image.free();
  resvg.free();
  return points.map(
    ([x, y]) =>
      plate[Math.floor((y * SIZE) / 100) * SIZE + Math.floor((x * SIZE) / 100)],
  );
}

beforeAll(loadCodecs);

describe("findRegions", () => {
  test("a label with a letter stacked on it", () => {
    expect(
      depths(
        path(rect(10, 10, 80, 80), "#54672d") +
          path(rect(30, 30, 40, 40), "#ffffff") +
          path(rect(40, 40, 20, 20), "#54672d"),
      ),
    ).toEqual({ label: 0, letter: 1, counter: 2, plated: true });
  });

  test("a label with holes that the letter fills", () => {
    expect(
      depths(
        path(rect(10, 10, 80, 80) + rect(30, 30, 40, 40), "#54672d") +
          path(rect(30, 30, 40, 40) + rect(40, 40, 20, 20), "#ffffff") +
          path(rect(40, 40, 20, 20), "#54672d"),
      ),
    ).toEqual({ label: 0, letter: 1, counter: 2, plated: true });
  });

  test("a label split into close shades is one region", () => {
    expect(
      depths(
        path(rect(10, 10, 80, 40) + rect(30, 30, 40, 20), "#54672d") +
          path(rect(10, 50, 80, 40) + rect(30, 50, 40, 20), "#62763a") +
          path(rect(30, 30, 40, 40) + rect(40, 40, 20, 20), "#ffffff") +
          path(rect(40, 40, 20, 10), "#54672d") +
          path(rect(40, 50, 20, 10), "#62763a"),
      ),
    ).toEqual({ label: 0, letter: 1, counter: 2, plated: true });
  });

  test("a ring is all depth 0", () => {
    expect(
      depths(path(rect(10, 10, 80, 80) + rect(30, 30, 40, 40), "#54672d")),
    ).toEqual({ label: 0, letter: 0, counter: 0, plated: false });
  });

  test("a tiny highlight is not content", () => {
    const all = depths(
      path(rect(10, 10, 80, 80), "#54672d") +
        path(rect(45, 45, 4, 4), "#ffffff"),
    );
    expect(all).toEqual({ label: 0, letter: 0, counter: 0, plated: false });
  });

  test("a plate covers its content, and nothing beside it", () => {
    const arrows = path(rect(10, 70, 80, 20) + rect(30, 70, 40, 10), "#cc0000");
    expect(
      plated(
        path(rect(10, 10, 80, 50), "#000000") +
          path(rect(40, 25, 20, 20), "#ffffff") +
          arrows,
        [15, 15],
        [50, 35],
        [15, 85],
      ),
    ).toEqual([1, 1, 0]);
  });

  test("a letter with a counter beside a wide wordmark is not a plate", () => {
    const bars = path(rect(10, 10, 10, 80) + rect(30, 10, 10, 80), "#222222");
    const ring = path(rect(60, 40, 20, 20) + rect(65, 45, 10, 10), "#222222");
    const dot = path(rect(67, 47, 6, 6), "#ff0000");
    expect(plated(bars + ring + dot, [62, 50], [70, 50]).some(Boolean)).toBe(
      false,
    );
  });

  test("content that fills nearly all of a region is not on a plate", () => {
    expect(
      plated(
        path(rect(10, 10, 80, 80) + rect(12, 12, 76, 76), "#54672d") +
          path(rect(12, 12, 76, 76), "#ffffff"),
        [50, 50],
      ),
    ).toEqual([0]);
  });

  test("a region with a ragged outline is not a plate", () => {
    const open = path("M10 10h80v25h-60v30h60v25h-80Z", "#54672d");
    const mark = path(rect(15, 12, 40, 20), "#ffffff");
    expect(plated(open + mark, [30, 20], [20, 50]).some(Boolean)).toBe(false);
  });

  test("shapes side by side are all depth 0", () => {
    expect(
      depths(
        path(rect(10, 10, 40, 80), "#54672d") +
          path(rect(50, 10, 40, 80), "#ffffff"),
      ),
    ).toEqual({ label: 0, letter: 0, counter: 0, plated: false });
  });
});
