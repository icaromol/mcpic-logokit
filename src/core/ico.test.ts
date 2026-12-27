import { loadImage } from "@napi-rs/canvas";
import { beforeAll, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { toIco } from "./ico.ts";
import { toPng } from "./raster.ts";

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><circle cx="2" cy="2" r="2" fill="#336699"/></svg>';

beforeAll(loadCodecs);

test("packs PNG entries into an ICO", async () => {
  const images = [16, 32, 48].map((size) => ({
    size,
    png: toPng(SVG, size),
  }));
  const ico = toIco(images);
  const view = new DataView(ico.buffer);

  expect([view.getUint16(0, true), view.getUint16(2, true)]).toEqual([0, 1]);
  expect(view.getUint16(4, true)).toBe(3);

  for (const [index, { size, png }] of images.entries()) {
    const entry = 6 + 16 * index;
    expect(view.getUint8(entry)).toBe(size);
    expect(view.getUint8(entry + 1)).toBe(size);
    expect(view.getUint16(entry + 6, true)).toBe(32);
    expect(view.getUint32(entry + 8, true)).toBe(png.length);
    const offset = view.getUint32(entry + 12, true);
    const stored = ico.subarray(offset, offset + png.length);
    expect(stored).toEqual(png);
    const image = await loadImage(Buffer.from(stored));
    expect([image.width, image.height]).toEqual([size, size]);
  }
});

test("stores 256 as 0 in the directory", () => {
  const png = toPng(SVG, 256);
  const ico = toIco([{ size: 256, png }]);
  expect(ico[6]).toBe(0);
  expect(ico[7]).toBe(0);
  expect(ico.length).toBe(22 + png.length);
});
