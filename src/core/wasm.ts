import { init as initWebp } from "@jsquash/webp/encode.js";
import { loadEngine } from "@mcpic/svgify";
import { initWasm } from "@resvg/resvg-wasm";

let ready: Promise<void> | undefined;

/** The caller reads and compiles the .wasm files; the core does no I/O. */
export function initCodecs(wasm: {
  resvg: Uint8Array<ArrayBuffer>;
  webp: Parameters<typeof initWebp>[0];
  trace: Uint8Array<ArrayBuffer>;
}): Promise<void> {
  ready ??= (async () => {
    await initWasm(wasm.resvg);
    await initWebp(wasm.webp);
    await loadEngine(wasm.trace);
  })();
  return ready;
}
