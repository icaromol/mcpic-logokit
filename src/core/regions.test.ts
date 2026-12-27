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

  test("shapes side by side are all depth 0", () => {
    expect(
      depths(
        path(rect(10, 10, 40, 80), "#54672d") +
          path(rect(50, 10, 40, 80), "#ffffff"),
      ),
    ).toEqual({ label: 0, letter: 0, counter: 0, plated: false });
  });
});
