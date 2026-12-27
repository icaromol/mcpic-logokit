import { readFile } from "node:fs/promises";
import { initCodecs } from "../core/wasm.ts";

// Neither the Node types nor the ES lib declare it.
declare const WebAssembly: {
  compile(bytes: Uint8Array): Promise<never>;
};

const load = async (specifier: string) =>
  new Uint8Array(await readFile(new URL(import.meta.resolve(specifier))));

export async function loadCodecs(): Promise<void> {
  // The package exports no path to its wasm file.
  const trace = import.meta
    .resolve("@mcpic/svgify")
    .replace(/core\/trace\.js$/, "vendor/inkvec/inkvec_wasm_bg.wasm");
  await initCodecs({
    trace: new Uint8Array(await readFile(new URL(trace))),
    resvg: await load("@resvg/resvg-wasm/index_bg.wasm"),
    webp: await WebAssembly.compile(
      await load("@jsquash/webp/codec/enc/webp_enc_simd.wasm"),
    ),
  });
}
