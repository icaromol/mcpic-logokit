import encodeWebp from "@jsquash/webp/encode.js";
import { Resvg } from "@resvg/resvg-wasm";

function render<T>(
  svg: string,
  width: number,
  read: (image: ReturnType<InstanceType<typeof Resvg>["render"]>) => T,
): T {
  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: width } });
  try {
    const image = resvg.render();
    try {
      return read(image);
    } finally {
      image.free();
    }
  } finally {
    resvg.free();
  }
}

/** Codecs must already be initialised. */
export function toPng(svg: string, width: number): Uint8Array {
  return render(svg, width, (image) => image.asPng());
}

/** Codecs must already be initialised. */
export async function toWebp(svg: string, width: number): Promise<Uint8Array> {
  const { pixels, w, h } = render(svg, width, (image) => ({
    pixels: new Uint8ClampedArray(image.pixels),
    w: image.width,
    h: image.height,
  }));

  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] as number;
    if (alpha === 0 || alpha === 255) continue;
    for (let c = i; c < i + 3; c++) {
      pixels[c] = ((pixels[c] as number) * 255) / alpha;
    }
  }

  const webp = await encodeWebp(
    { data: pixels, width: w, height: h } as unknown as Parameters<
      typeof encodeWebp
    >[0],
    { lossless: 1, exact: 1 },
  );
  return new Uint8Array(webp);
}
