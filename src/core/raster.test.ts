import { createCanvas, loadImage } from "@napi-rs/canvas";
import { beforeAll, describe, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { toPng, toWebp } from "./raster.ts";

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const HALF_RED = `<svg ${NS} viewBox="0 0 4 4"><rect width="4" height="4" fill="#ff0000" fill-opacity="0.5"/></svg>`;
const ON_WHITE = `<svg ${NS} viewBox="0 0 4 4"><rect width="4" height="4" fill="#ffffff"/></svg>`;
const DOT = `<svg ${NS} viewBox="0 0 4 4"><circle cx="2" cy="2" r="1" fill="#00ff00"/></svg>`;

async function pixel(bytes: Uint8Array, x: number, y: number) {
  const image = await loadImage(Buffer.from(bytes));
  const ctx = createCanvas(image.width, image.height).getContext("2d");
  ctx.drawImage(image, 0, 0);
  return {
    width: image.width,
    height: image.height,
    rgba: [...ctx.getImageData(x, y, 1, 1).data],
  };
}

beforeAll(loadCodecs);

describe("toPng", () => {
  test("renders at the requested width", async () => {
    const png = toPng(HALF_RED, 64);
    expect(Buffer.from(png.subarray(0, 4)).toString("hex")).toBe("89504e47");
    const { width, height } = await pixel(png, 0, 0);
    expect([width, height]).toEqual([64, 64]);
  });

  test("is transparent unless the SVG paints a background", async () => {
    expect((await pixel(toPng(DOT, 16), 0, 0)).rgba).toEqual([0, 0, 0, 0]);
    expect((await pixel(toPng(ON_WHITE, 16), 0, 0)).rgba).toEqual([
      255, 255, 255, 255,
    ]);
  });
});

describe("toWebp", () => {
  test("is a WebP at the requested width", async () => {
    const webp = await toWebp(DOT, 32);
    expect(Buffer.from(webp.subarray(0, 4)).toString()).toBe("RIFF");
    expect(Buffer.from(webp.subarray(8, 12)).toString()).toBe("WEBP");
    const { width, height } = await pixel(webp, 0, 0);
    expect([width, height]).toEqual([32, 32]);
  });

  test("keeps a half-transparent colour unpremultiplied", async () => {
    const { rgba } = await pixel(await toWebp(HALF_RED, 8), 4, 4);
    const [r, g, b, a] = rgba as [number, number, number, number];
    expect(r).toBeGreaterThanOrEqual(253);
    expect(g).toBeLessThanOrEqual(2);
    expect(b).toBeLessThanOrEqual(2);
    expect(a).toBeGreaterThanOrEqual(126);
    expect(a).toBeLessThanOrEqual(129);
  });

  test("keeps transparent areas transparent", async () => {
    expect((await pixel(await toWebp(DOT, 16), 0, 0)).rgba[3]).toBe(0);
  });
});
