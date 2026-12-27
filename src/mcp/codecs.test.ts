import { Resvg } from "@resvg/resvg-wasm";
import { expect, test } from "vitest";
import { loadCodecs } from "./codecs.ts";

test("the codecs load from node_modules", async () => {
  await loadCodecs();
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><rect width="2" height="2"/></svg>';
  expect(new Resvg(svg).render().asPng().length).toBeGreaterThan(0);
});
