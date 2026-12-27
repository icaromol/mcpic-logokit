import { readFileSync } from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { Resvg } from "@resvg/resvg-wasm";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { beforeAll, describe, expect, test } from "vitest";
import { loadCodecs } from "../mcp/codecs.ts";
import { compose } from "./compose.ts";
import { loadArt } from "./load.ts";
import { toPdf } from "./pdf.ts";
import { LAYOUTS, SCHEMES } from "./types.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8");

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const WIDTH = 400;

let editor: ReturnType<typeof loadArt>;
let icon: ReturnType<typeof loadArt>;
let wordmark: ReturnType<typeof loadArt>;

beforeAll(async () => {
  await loadCodecs();
  editor = loadArt(fixture("editor-export.svg"), "e-");
  icon = loadArt(fixture("mcpic-icon.svg"), "i-");
  wordmark = loadArt(fixture("mcpic-wordmark.svg"), "w-");
});

async function renderPdf(bytes: Uint8Array) {
  const loading = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const page = await (await loading.promise).getPage(1);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: WIDTH / base.width });
  const canvas = createCanvas(
    Math.round(viewport.width),
    Math.round(viewport.height),
  );
  await page.render({
    canvas: canvas as never,
    canvasContext: canvas.getContext("2d") as never,
    viewport,
    background: "rgba(0,0,0,0)",
  }).promise;
  await loading.destroy();
  return {
    size: [base.width, base.height],
    width: canvas.width,
    height: canvas.height,
    data: canvas
      .getContext("2d")
      .getImageData(0, 0, canvas.width, canvas.height).data,
  };
}

async function renderSvg(svg: string) {
  const png = new Resvg(svg, { fitTo: { mode: "width", value: WIDTH } })
    .render()
    .asPng();
  const image = await loadImage(Buffer.from(png));
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data;
}

function difference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let total = 0;
  let bad = 0;
  for (let i = 0; i < a.length; i += 4) {
    let worst = Math.abs((a[i + 3] as number) - (b[i + 3] as number));
    for (let c = 0; c < 3; c++)
      worst = Math.max(
        worst,
        Math.abs(
          (a[i + c] as number) * (a[i + 3] as number) -
            (b[i + c] as number) * (b[i + 3] as number),
        ) / 255,
      );
    total += worst;
    if (worst > 96) bad++;
  }
  return { mean: total / (a.length / 4), bad: bad / (a.length / 4) };
}

async function expectSameAsSvg(svg: string) {
  const pdf = await renderPdf(toPdf(svg));
  const reference = await renderSvg(svg);
  expect(pdf.data.length).toBe(reference.length);
  const { mean, bad } = difference(pdf.data, reference);
  expect(mean).toBeLessThan(2);
  expect(bad).toBeLessThan(0.005);
  return pdf;
}

const svgOf = (body: string, viewBox = "0 0 100 100") =>
  `<svg ${NS} viewBox="${viewBox}">${body}</svg>`;

describe("toPdf renders like the PNG", () => {
  test.each(
    LAYOUTS.flatMap((layout) =>
      SCHEMES.map((scheme) => [layout, scheme] as const),
    ),
  )("mcpic %s in %s", async (layout, scheme) => {
    await expectSameAsSvg(compose(layout, scheme, "mcpic", icon, wordmark).svg);
  });

  test.each(
    LAYOUTS.flatMap((layout) =>
      SCHEMES.map((scheme) => [layout, scheme] as const),
    ),
  )("editor export %s in %s", async (layout, scheme) => {
    await expectSameAsSvg(
      compose(layout, scheme, "editor", editor, wordmark).svg,
    );
  });

  test("the page is the viewBox size in points", async () => {
    const out = compose("horizontal", "color-dark", "t", icon, wordmark);
    const pdf = await renderPdf(toPdf(out.svg));
    const [w, h] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/
      .exec(out.svg)
      ?.slice(1)
      .map(Number) ?? [0, 0];
    expect(pdf.size[0]).toBeCloseTo(w as number, 3);
    expect(pdf.size[1]).toBeCloseTo(h as number, 3);
  });
});

describe("toPdf features", () => {
  test("quadratic curves, round caps and joins", async () => {
    await expectSameAsSvg(
      svgOf(
        `<path d="M10 80 Q50 10 90 80" fill="none" stroke="#c0392b" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>`,
      ),
    );
  });

  test("fill-rule evenodd", async () => {
    await expectSameAsSvg(
      svgOf(
        `<path d="M10 10H90V90H10Z M30 30H70V70H30Z" fill="#2c3e50" fill-rule="evenodd"/>`,
      ),
    );
  });

  test("linecap, linejoin and miterlimit", async () => {
    await expectSameAsSvg(
      svgOf(
        `<path d="M15 85 L50 15 L85 85" fill="none" stroke="#000" stroke-width="10" stroke-linecap="square" stroke-linejoin="bevel"/>` +
          `<path d="M15 95 L50 40 L85 95" fill="none" stroke="#16a085" stroke-width="6" stroke-miterlimit="1.5"/>`,
      ),
    );
  });

  test("dash array and offset", async () => {
    await expectSameAsSvg(
      svgOf(
        `<path d="M10 30H90" stroke="#000" stroke-width="8" stroke-dasharray="12 6" stroke-dashoffset="4"/>` +
          `<path d="M10 60H90" stroke="#8e44ad" stroke-width="8" stroke-dasharray="10 4 2" stroke-linecap="round"/>`,
      ),
    );
  });

  test("fill, stroke and group opacity", async () => {
    await expectSameAsSvg(
      svgOf(
        `<rect width="100" height="100" fill="#ecf0f1"/>` +
          `<path d="M20 20H70V70H20Z" fill="#e74c3c" fill-opacity="0.5" stroke="#2980b9" stroke-opacity="0.4" stroke-width="16"/>` +
          `<g opacity="0.5"><circle cx="65" cy="65" r="25" fill="#27ae60"/><circle cx="80" cy="50" r="20" fill="#f39c12"/></g>`,
      ),
    );
  });

  test("nested groups with transform, opacity and clip", async () => {
    await expectSameAsSvg(
      svgOf(
        `<defs><clipPath id="c"><circle cx="50" cy="50" r="40"/></clipPath></defs>` +
          `<g transform="translate(10 5) scale(0.8)" opacity="0.7" clip-path="url(#c)">` +
          `<rect width="100" height="50" fill="#e67e22"/>` +
          `<g transform="rotate(30 50 50)" opacity="0.6"><rect x="20" y="20" width="60" height="60" fill="#34495e"/></g></g>`,
      ),
    );
  });

  test("clipPath with a transform, a nested clip-path and an evenodd rule", async () => {
    await expectSameAsSvg(
      svgOf(
        `<defs><clipPath id="outer"><rect x="10" y="10" width="80" height="60"/></clipPath>` +
          `<clipPath id="inner" clip-path="url(#outer)" transform="rotate(20 50 50)"><path d="M10 10H90V90H10Z M35 35H65V65H35Z" clip-rule="evenodd"/></clipPath></defs>` +
          `<rect width="100" height="100" fill="#1abc9c" clip-path="url(#inner)"/>`,
      ),
    );
  });

  test("a clipPath of two shapes is their union", async () => {
    await expectSameAsSvg(
      svgOf(
        `<defs><clipPath id="c"><rect x="5" y="5" width="50" height="50"/><rect x="40" y="40" width="55" height="55"/></clipPath></defs>` +
          `<rect width="100" height="100" fill="#d35400" clip-path="url(#c)"/>`,
      ),
    );
  });

  test("a viewBox that does not start at the origin", async () => {
    await expectSameAsSvg(
      svgOf(
        `<rect x="-20" y="-10" width="40" height="30" fill="#c0392b"/><circle cx="30" cy="30" r="15" fill="#2980b9"/>`,
        "-30 -20 100 80",
      ),
    );
  });

  test("a path with paint-order stroke", async () => {
    await expectSameAsSvg(
      svgOf(
        `<path d="M20 20H80V80H20Z" fill="#f1c40f" stroke="#2c3e50" stroke-width="20" paint-order="stroke"/>`,
      ),
    );
  });

  test("the editor export keeps its curves, stroke, clip and opacity", async () => {
    const pdf = await expectSameAsSvg(fixture("editor-export.svg"));
    expect(pdf.size).toEqual([120, 120]);
  });
});

describe("toPdf structure", () => {
  test("is vector, with xref offsets that point at their objects", () => {
    const bytes = toPdf(
      compose("horizontal", "color-on-dark", "t", icon, wordmark).svg,
    );
    const text = Buffer.from(bytes).toString("latin1");
    expect(text).toMatch(/^%PDF-1\.4\n/);
    expect(text).not.toMatch(/\/Subtype\s*\/Image/);
    const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)?.[1]);
    expect(text.slice(start, start + 5)).toBe("xref\n");
    const [, count] = /^xref\n0 (\d+)\n/.exec(text.slice(start)) as string[];
    const entries = [
      ...text.slice(start).matchAll(/^(\d{10}) \d{5} ([nf]) $/gm),
    ];
    expect(entries).toHaveLength(Number(count));
    entries.slice(1).forEach((entry, i) => {
      expect(entry[2]).toBe("n");
      expect(text.startsWith(`${i + 1} 0 obj\n`, Number(entry[1]))).toBe(true);
    });
  });

  test("converts every quadratic to a cubic", () => {
    const text = Buffer.from(
      toPdf(svgOf(`<path d="M10 80 Q50 10 90 80" fill="#000"/>`)),
    ).toString("latin1");
    expect(text).toMatch(/ c\n/);
  });
});

describe("toPdf refuses what it cannot draw", () => {
  test("a gradient", () => {
    expect(() => toPdf(fixture("gradient.svg"))).toThrow(/gradient/);
  });

  test("a stroke gradient", () => {
    expect(() =>
      toPdf(
        svgOf(
          `<defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs>` +
            `<path d="M10 20H90V80" fill="none" stroke="url(#g)" stroke-width="10"/>`,
        ),
      ),
    ).toThrow(/gradient/);
  });

  test("a mask", () => {
    expect(() =>
      toPdf(
        svgOf(
          `<defs><mask id="m"><rect width="50" height="100" fill="#fff"/></mask></defs>` +
            `<rect width="100" height="100" mask="url(#m)"/>`,
        ),
      ),
    ).toThrow(/mask/);
  });

  test("a filter", () => {
    expect(() =>
      toPdf(
        svgOf(
          `<defs><filter id="f"><feGaussianBlur stdDeviation="3"/></filter></defs>` +
            `<rect width="100" height="100" filter="url(#f)"/>`,
        ),
      ),
    ).toThrow(/filter/);
  });

  test("a blend mode", () => {
    expect(() =>
      toPdf(
        svgOf(
          `<rect width="100" height="100" fill="#f00"/><rect width="50" height="50" fill="#00f" style="mix-blend-mode:multiply"/>`,
        ),
      ),
    ).toThrow(/mix-blend-mode/);
  });

  test("a clipPath of overlapping evenodd shapes", () => {
    expect(() =>
      toPdf(
        svgOf(
          `<defs><clipPath id="c"><path d="M0 0H50V50H0Z" clip-rule="evenodd"/><path d="M25 25H75V75H25Z"/></clipPath></defs>` +
            `<rect width="100" height="100" clip-path="url(#c)"/>`,
        ),
      ),
    ).toThrow(/clipPath/);
  });

  test("something that is not an SVG", () => {
    expect(() => toPdf("<html/>")).toThrow();
  });
});
