import { toolBuild } from "@mcpic/config/tsdown";
import { defineConfig } from "tsdown";

export default defineConfig({
  ...toolBuild,
  entry: {
    core: "src/core/kit.ts",
    mcp: "src/mcp/tools.ts",
    wasm: "src/core/wasm.ts",
  },
});
