import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadCodecs } from "./codecs.ts";
import { readInput } from "./input.ts";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));

let dir: string;

beforeAll(async () => {
  await loadCodecs();
  dir = await mkdtemp(join(tmpdir(), "logokit-input-"));
});

afterAll(() => rm(dir, { recursive: true, force: true }));

const readSvg = async (path: string) => (await readInput(path)).svg;

describe("readInput", () => {
  test("returns the text of an SVG", async () => {
    const svg = await readSvg(fixture("mcpic-icon.svg"));
    expect(svg).toMatch(/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/);
  });

  test("traces a transparent PNG", async () => {
    const input = await readInput(fixture("editor-export-transparent.png"));
    expect(input.svg).toContain("<path");
    expect(input.removedBackground).toBe(false);
  });

  test.each(["opaque.png", "photo.jpg"])(
    "removes the flat background of %s",
    async (name) => {
      const input = await readInput(fixture(name));
      expect(input.svg).toMatch(/<svg[\s>]/);
      expect(input.removedBackground).toBe(true);
    },
  );

  describe("removing a flat background", () => {
    const paint = async (
      name: string,
      draw: (
        context: ReturnType<ReturnType<typeof createCanvas>["getContext"]>,
      ) => void,
    ) => {
      const canvas = createCanvas(300, 300);
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, 300, 300);
      draw(context);
      const path = join(dir, `${name}.png`);
      await writeFile(path, canvas.toBuffer("image/png"));
      return readInput(path);
    };

    test("clears the same colour enclosed by the logo", async () => {
      const solid = await paint("solid", (c) => {
        c.fillStyle = "#000000";
        c.fillRect(50, 50, 200, 200);
      });
      const counter = await paint("counter", (c) => {
        c.fillStyle = "#000000";
        c.fillRect(50, 50, 200, 200);
        c.fillStyle = "#ffffff";
        c.fillRect(110, 110, 80, 80);
      });
      expect(solid.removedBackground).toBe(true);
      expect(counter.svg).not.toBe(solid.svg);
      expect(counter.svg).not.toMatch(/#fff|rgb\(255,\s*255,\s*255\)/i);
    });

    test("accepts a sharp pale logo", async () => {
      const input = await paint("pale", (c) => {
        c.fillStyle = "#f2b705";
        c.fillRect(60, 60, 180, 180);
      });
      expect(input.removedBackground).toBe(true);
    });
  });

  describe("reducing the palette", () => {
    const fills = (svg: string) =>
      new Set(
        [...svg.matchAll(/fill="(#[0-9a-f]{3,8}|rgb[^"]*)"/gi)].map(
          (m) => m[1],
        ),
      );

    test("traces a noisy logo with a small set of colours", async () => {
      const canvas = createCanvas(200, 200);
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, 200, 200);
      let seed = 1;
      const noise = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed % 17) - 8;
      };
      const paintNoisy = (x0: number, x1: number, rgb: number[]) => {
        for (let x = x0; x < x1; x++) {
          for (let y = 40; y < 160; y++) {
            const [r = 0, g = 0, b = 0] = rgb;
            context.fillStyle = `rgb(${r + noise()} ${g + noise()} ${b + noise()})`;
            context.fillRect(x, y, 1, 1);
          }
        }
      };
      paintNoisy(40, 100, [200, 30, 30]);
      paintNoisy(100, 160, [20, 60, 180]);
      const path = join(dir, "noisy.png");
      await writeFile(path, canvas.toBuffer("image/png"));

      const input = await readInput(path);
      expect(input.removedBackground).toBe(true);
      expect(fills(input.svg).size).toBeGreaterThanOrEqual(2);
      expect(fills(input.svg).size).toBeLessThanOrEqual(24);
    });

    test("turns partial alpha into fully opaque or fully clear", async () => {
      const canvas = createCanvas(100, 100);
      const context = canvas.getContext("2d");
      context.fillStyle = "rgba(0, 0, 0, 0.3)";
      context.fillRect(0, 0, 50, 100);
      context.fillStyle = "rgba(0, 0, 0, 0.7)";
      context.fillRect(50, 0, 50, 100);
      const path = join(dir, "alpha.png");
      await writeFile(path, canvas.toBuffer("image/png"));

      const input = await readInput(path);
      expect(input.removedBackground).toBe(false);
      expect(input.svg).not.toMatch(/opacity/i);
      expect(fills(input.svg)).toEqual(new Set(["#000000"]));
      expect(input.svg).toMatch(
        /x="49\.50"[^>]*width="50\.00"|d="M49\.50,-0\.50L49\.50,99\.50L99\.50,99\.50/,
      );
    });
  });

  describe("refuses", () => {
    test("an opaque image when removal is off", async () => {
      await expect(
        readInput(fixture("opaque.png"), { removeBackground: false }),
      ).rejects.toThrow(/transparent background/);
    });

    test("a background that is not flat", async () => {
      const canvas = createCanvas(64, 64);
      const context = canvas.getContext("2d");
      for (let x = 0; x < 64; x++) {
        context.fillStyle = `rgb(${x * 4} 0 0)`;
        context.fillRect(x, 0, 1, 64);
      }
      const path = join(dir, "busy.png");
      await writeFile(path, canvas.toBuffer("image/png"));
      await expect(readInput(path)).rejects.toThrow(/not a flat colour/);
    });

    test("a background that fades, such as a vignette", async () => {
      const canvas = createCanvas(300, 300);
      const context = canvas.getContext("2d");
      const gradient = context.createRadialGradient(
        150,
        150,
        60,
        150,
        150,
        215,
      );
      gradient.addColorStop(0, "#14a0b4");
      gradient.addColorStop(1, "#066478");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 300, 300);
      context.fillStyle = "#ffffff";
      context.fillRect(100, 80, 100, 140);
      const path = join(dir, "vignette.png");
      await writeFile(path, canvas.toBuffer("image/png"));
      await expect(readInput(path)).rejects.toThrow(/not a flat colour/);
    });

    test("a relative path", async () => {
      await expect(readSvg("fixtures/mcpic-icon.svg")).rejects.toThrow(
        /must be absolute/,
      );
    });

    test("a missing file", async () => {
      await expect(readSvg(join(dir, "missing.svg"))).rejects.toThrow(
        /File not found/,
      );
    });

    test("another extension", async () => {
      const path = join(dir, "logo.gif");
      await writeFile(path, "GIF89a");
      await expect(readSvg(path)).rejects.toThrow(/Unsupported file type/);
    });

    test("a file over 25 MB", async () => {
      const path = join(dir, "big.svg");
      await writeFile(path, "");
      await truncate(path, 25 * 1024 * 1024 + 1);
      await expect(readSvg(path)).rejects.toThrow(/larger than 25 MB/);
    });

    test("a PNG that is not a PNG", async () => {
      const path = join(dir, "fake.png");
      await writeFile(path, "not a png at all, just text bytes");
      await expect(readSvg(path)).rejects.toThrow(/not a valid PNG/);
    });
  });
});
