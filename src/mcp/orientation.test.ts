import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { createCanvas } from "@napi-rs/canvas";
import { Resvg } from "@resvg/resvg-wasm";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadCodecs } from "./codecs.ts";
import { readInput } from "./input.ts";

let dir: string;

beforeAll(async () => {
  await loadCodecs();
  dir = await mkdtemp(join(tmpdir(), "logokit-orientation-"));
});

afterAll(() => rm(dir, { recursive: true, force: true }));

type Format = "png" | "jpg";

/** A TIFF block whose only entry is the orientation tag. */
function tiff(value: number, { little = true, type = 3 } = {}) {
  const block = Buffer.alloc(26);
  const u16 = (v: number, at: number) =>
    little ? block.writeUInt16LE(v, at) : block.writeUInt16BE(v, at);
  const u32 = (v: number, at: number) =>
    little ? block.writeUInt32LE(v, at) : block.writeUInt32BE(v, at);
  block.write(little ? "II" : "MM", 0);
  u16(42, 2);
  u32(8, 4);
  u16(1, 8);
  u16(0x0112, 10);
  u16(type, 12);
  u32(1, 14);
  u16(value, 18);
  return block;
}

function exifChunk(block: Buffer) {
  const chunk = Buffer.alloc(block.length + 12);
  chunk.writeUInt32BE(block.length, 0);
  chunk.write("eXIf", 4);
  block.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

function exifSegment(block: Buffer) {
  const header = Buffer.from("\xff\xe1\0\0Exif\0\0", "latin1");
  header.writeUInt16BE(block.length + 8, 2);
  return Buffer.concat([header, block]);
}

/** Adds the EXIF block after IHDR (PNG) or SOI (JPEG), or where asked. */
function tag(image: Buffer, format: Format, block: Buffer, at?: number) {
  const offset = at ?? (format === "png" ? 33 : 2);
  return Buffer.concat([
    image.subarray(0, offset),
    format === "png" ? exifChunk(block) : exifSegment(block),
    image.subarray(offset),
  ]);
}

/**
 * The letter F, 60x40 units when upright, stored the way a camera that writes
 * this orientation would: each stored pixel is taken from where it is shown.
 */
function stored(format: Format, orientation: number, unit = 4) {
  const [W, H] = [60 * unit, 40 * unit];
  const ink = (X: number, Y: number) => {
    const x = X / unit;
    const y = Y / unit;
    return (
      (x >= 10 && x < 20 && y >= 5 && y < 35) ||
      (x >= 20 && x < 50 && y >= 5 && y < 12) ||
      (x >= 20 && x < 38 && y >= 18 && y < 24)
    );
  };
  const [w, h] = orientation >= 5 ? [H, W] : [W, H];
  const canvas = createCanvas(w, h);
  const context = canvas.getContext("2d");
  const pixels = context.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [X = 0, Y = 0] = [
        [x, y],
        [w - 1 - x, y],
        [w - 1 - x, h - 1 - y],
        [x, h - 1 - y],
        [y, x],
        [h - 1 - y, x],
        [h - 1 - y, w - 1 - x],
        [y, w - 1 - x],
      ][orientation - 1] ?? [x, y];
      // PNG keeps a transparent background; JPEG has a white one to remove.
      const colour = ink(X, Y)
        ? [200, 30, 30, 255]
        : [255, 255, 255, format === "png" ? 0 : 255];
      pixels.data.set(colour, (y * w + x) * 4);
    }
  }
  context.putImageData(pixels, 0, 0);
  return format === "png"
    ? canvas.toBuffer("image/png")
    : canvas.toBuffer("image/jpeg", 95);
}

async function read(format: Format, bytes: Buffer) {
  const path = join(dir, `input.${format}`);
  await writeFile(path, bytes);
  return (await readInput(path)).svg;
}

function render(svg: string) {
  const resvg = new Resvg(svg);
  const image = resvg.render();
  const result = {
    width: image.width,
    height: image.height,
    pixels: Uint8Array.from(image.pixels),
  };
  image.free();
  resvg.free();
  return result;
}

/** Share of pixels whose coverage differs between the two drawings. */
async function difference(format: Format, bytes: Buffer, unit = 4) {
  const expected = render(await read(format, stored(format, 1, unit)));
  const actual = render(await read(format, bytes));
  expect([actual.width, actual.height]).toEqual([
    expected.width,
    expected.height,
  ]);
  let different = 0;
  for (let i = 3; i < expected.pixels.length; i += 4) {
    if (Math.abs((actual.pixels[i] ?? 0) - (expected.pixels[i] ?? 0)) > 128) {
      different++;
    }
  }
  return different / (expected.pixels.length / 4);
}

const ORIENTATIONS = [1, 2, 3, 4, 5, 6, 7, 8];

describe.each(["png", "jpg"] as const)("EXIF orientation in %s", (format) => {
  test.each(ORIENTATIONS)("%i is traced upright", async (orientation) => {
    const bytes = tag(stored(format, orientation), format, tiff(orientation));
    expect(await difference(format, bytes)).toBeLessThan(0.005);
  });

  test("is read from a big-endian block", async () => {
    const bytes = tag(stored(format, 6), format, tiff(6, { little: false }));
    expect(await difference(format, bytes)).toBeLessThan(0.005);
  });

  test("is applied to an image that is also scaled down", async () => {
    const bytes = tag(stored(format, 6, 20), format, tiff(6));
    expect(await difference(format, bytes, 20)).toBeLessThan(0.005);
  });

  const image = () => stored(format, 1);
  test.each([
    ["a value of 0", () => tag(image(), format, tiff(0))],
    ["a value of 9", () => tag(image(), format, tiff(9))],
    ["the wrong type", () => tag(image(), format, tiff(6, { type: 4 }))],
    ["a cut block", () => tag(image(), format, tiff(6).subarray(0, 14))],
    ["no TIFF header", () => tag(image(), format, Buffer.alloc(26))],
    [
      "two blocks that disagree",
      () => tag(tag(image(), format, tiff(6)), format, tiff(3)),
    ],
  ])("refuses %s", async (_, bytes) => {
    await expect(read(format, bytes())).rejects.toThrow(/orientation/);
  });
});

describe("an eXIf chunk after the image data", () => {
  // IEND is the last 12 bytes.
  const late = (value: number) => {
    const image = stored("png", 1);
    return tag(image, "png", tiff(value), image.length - 12);
  };

  test("is refused when it asks for a rotation", async () => {
    await expect(read("png", late(6))).rejects.toThrow(/orientation/);
  });

  test("is accepted when it says upright", async () => {
    expect(await difference("png", late(1))).toBeLessThan(0.005);
  });
});

describe("JPEG headers", () => {
  /** Where the segment that follows the frame header (SOF0) starts. */
  function afterFrame(image: Buffer) {
    let at = 2;
    while (image[at + 1] !== 0xc0) at += 2 + image.readUInt16BE(at + 2);
    return at + 2 + image.readUInt16BE(at + 2);
  }

  const insert = (image: Buffer, ...parts: Buffer[]) => {
    const at = afterFrame(image);
    return Buffer.concat([image.subarray(0, at), ...parts, image.subarray(at)]);
  };

  // FF 00 is not a marker: read as one, 40 00 would be a length past the end.
  const fillers = [
    ["a stray 00", Buffer.from([0x00])],
    ["FF 00", Buffer.from([0xff, 0x00, 0x40, 0x00])],
  ] as const;

  test.each(fillers)("are read past %s", async (_, filler) => {
    const image = stored("jpg", 1);
    expect(await read("jpg", insert(image, filler))).toBe(
      await read("jpg", image),
    );
  });

  test.each(fillers)(
    "still give the orientation declared after %s",
    async (_, filler) => {
      const bytes = insert(stored("jpg", 6), filler, exifSegment(tiff(6)));
      expect(await difference("jpg", bytes)).toBeLessThan(0.005);
    },
  );

  test("ignore an APP1 whose identifier is not Exif", async () => {
    const segment = exifSegment(tiff(6));
    segment.write("X", 9);
    const image = stored("jpg", 1);
    expect(await read("jpg", insert(image, segment))).toBe(
      await read("jpg", image),
    );
  });
});
