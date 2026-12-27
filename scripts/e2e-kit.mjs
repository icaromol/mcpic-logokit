// Drives the built MCP tool on the fixtures. Run after `pnpm build`.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { tools } from "../dist/mcp.js";

const tool = tools.find((t) => t.name === "logokit_export");
const out = mkdtempSync(join(tmpdir(), "logokit-"));
const fixture = (file) => resolve("fixtures", file);
let failures = 0;
const report = (label, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok" : "FAIL"} ${label} ${detail}`.trim());
};

async function makes(name, args, flags) {
  const result = await tool.run({ output_dir: out, name, ...args });
  const text = result.content.map((c) => c.text).join("\n");
  if (result.isError) return report(name, false, text);
  const check = spawnSync(
    process.execPath,
    ["scripts/check-kit.mjs", join(out, name), ...flags],
    { encoding: "utf8" },
  );
  report(name, check.status === 0, check.status === 0 ? "" : check.stdout);
  return text;
}

async function refuses(label, args, pattern) {
  const result = await tool.run({ output_dir: out, name: label, ...args });
  const text = result.content.map((c) => c.text).join("\n");
  report(
    `refuses ${label}`,
    result.isError === true &&
      pattern.test(text) &&
      !existsSync(join(out, `${label}.zip`)),
    text,
  );
}

const mcpic = {
  icon_path: fixture("mcpic-icon.svg"),
  wordmark_path: fixture("mcpic-wordmark.svg"),
};
await makes("mcpic", mcpic, []);
await makes("editor", { icon_path: fixture("editor-export.svg") }, [
  "--icon-only",
]);
await makes("traced", { icon_path: fixture("editor-export-transparent.png") }, [
  "--icon-only",
]);
const gradient = await makes(
  "gradient",
  { icon_path: fixture("gradient.svg") },
  ["--icon-only", "--gradient"],
);
report("gradient warns about pdf", /gradient/i.test(gradient ?? ""));
await makes("opaque-png", { icon_path: fixture("opaque.png") }, [
  "--icon-only",
]);
await makes("jpeg", { icon_path: fixture("photo.jpg") }, ["--icon-only"]);
await refuses(
  "removal-off",
  { icon_path: fixture("photo.jpg"), remove_background: false },
  /transparen/i,
);
await refuses(
  "live-text",
  { icon_path: fixture("live-text.svg") },
  /outline|path|curve/i,
);
await refuses(
  "relative",
  { icon_path: "fixtures/mcpic-icon.svg" },
  /absolute/i,
);
const again = await tool.run({ output_dir: out, name: "mcpic", ...mcpic });
report("refuses to overwrite", again.isError === true);

rmSync(out, { recursive: true, force: true });
console.log(`e2e-kit: ${failures} failure(s)`);
process.exit(failures ? 1 : 0);
