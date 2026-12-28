import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { tools } from "./tools.ts";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url));

const tool = tools.find((t) => t.name === "logokit");
if (!tool) throw new Error("logokit is missing");

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "logokit-tools-"));
});

afterAll(() => rm(dir, { recursive: true, force: true }));

async function exportKit(args: Record<string, unknown>) {
  const result = await tool?.run({ output_dir: dir, ...args });
  const text = result?.content[0]?.text ?? "";
  return { isError: result?.isError === true, text };
}

describe("logokit", () => {
  test("describes itself with the words an agent searches for", () => {
    const description = tool?.description.toLowerCase() ?? "";
    expect(description).toContain("brand kit");
    expect(description).toContain("favicon");
    expect(description).toContain("app icons");
  });

  test("writes the folder and the zip for an icon and a wordmark", async () => {
    const { isError, text } = await exportKit({
      icon_path: fixture("mcpic-icon.svg"),
      wordmark_path: fixture("mcpic-wordmark.svg"),
    });
    expect(isError).toBe(false);
    const reply = JSON.parse(text);
    expect(reply.output_dir).toBe(join(dir, "mcpic-icon"));
    expect(reply.zip).toBe(join(dir, "mcpic-icon.zip"));
    expect(Array.isArray(reply.warnings)).toBe(true);

    const found = (
      await readdir(reply.output_dir, { recursive: true, withFileTypes: true })
    ).filter((entry) => entry.isFile());
    expect(reply.files).toBe(found.length);
    expect(found.length).toBeGreaterThan(80);

    const entries = Object.keys(
      unzipSync(new Uint8Array(await readFile(reply.zip))),
    );
    expect(entries).toHaveLength(found.length);
    expect(entries).toContain("mcpic-icon/favicon.ico");
    expect(entries).toContain(
      "mcpic-icon/stacked/mcpic-icon-stacked-white.pdf",
    );
  });

  test("writes only the icon layout without a wordmark, and warns about a gradient", async () => {
    const { isError, text } = await exportKit({
      icon_path: fixture("gradient.svg"),
      name: "grad",
    });
    expect(isError).toBe(false);
    const reply = JSON.parse(text);
    expect(reply.warnings.join(" ")).toMatch(/gradient/i);
    const files = await readdir(reply.output_dir, { recursive: true });
    expect(files).toContain(join("icon", "grad-icon-white.pdf"));
    expect(files).not.toContain(join("icon", "grad-icon-color-dark.pdf"));
    expect(files).not.toContain(
      join("horizontal", "grad-horizontal-white.svg"),
    );
  });

  test("without_label false leaves out the noplate files", async () => {
    const { isError, text } = await exportKit({
      icon_path: fixture("mcpic-icon.svg"),
      name: "label-off",
      without_label: false,
      per_letter_colors: false,
    });
    expect(isError).toBe(false);
    const files = await readdir(JSON.parse(text).output_dir, {
      recursive: true,
    });
    expect(files.some((file) => file.includes("noplate"))).toBe(false);
    expect(files).toContain(join("icon", "label-off-icon-white.svg"));
  });

  test.each(["without_label", "per_letter_colors", "remove_background"])(
    "refuses a non-boolean %s",
    async (key) => {
      const { isError, text } = await exportKit({
        icon_path: fixture("mcpic-icon.svg"),
        name: "badtype",
        [key]: "no",
      });
      expect(isError).toBe(true);
      expect(text).toBe(`${key} must be true or false.`);
    },
  );

  test("uses the given name", async () => {
    const { isError, text } = await exportKit({
      icon_path: fixture("editor-export.svg"),
      name: "named.v1_x",
    });
    expect(isError).toBe(false);
    expect(JSON.parse(text).output_dir).toBe(join(dir, "named.v1_x"));
  });

  test("never overwrites a folder or a zip", async () => {
    const args = { icon_path: fixture("editor-export.svg") };
    await mkdir(join(dir, "taken"));
    const folder = await exportKit({ ...args, name: "taken" });
    expect(folder.isError).toBe(true);
    expect(folder.text).toMatch(/already exists/);

    await writeFile(join(dir, "zipped.zip"), "x");
    const zip = await exportKit({ ...args, name: "zipped" });
    expect(zip.isError).toBe(true);
    expect(await readdir(dir)).not.toContain("zipped");
  });

  test.each([
    [
      "an opaque PNG with removal off",
      { icon_path: fixture("opaque.png"), remove_background: false },
      /transparent/i,
    ],
    [
      "a JPEG with removal off",
      { icon_path: fixture("photo.jpg"), remove_background: false },
      /transparent/i,
    ],
    ["live text", { icon_path: fixture("live-text.svg") }, /outline/i],
    ["a relative path", { icon_path: "fixtures/mcpic-icon.svg" }, /absolute/i],
    [
      "an invalid name",
      { icon_path: fixture("mcpic-icon.svg"), name: "../evil" },
      /not valid/,
    ],
    [
      "a relative output_dir",
      { icon_path: fixture("mcpic-icon.svg"), output_dir: "out" },
      /absolute/i,
    ],
    ["a missing icon_path", {}, /icon_path is required/],
  ])("refuses %s and leaves nothing behind", async (_label, args, pattern) => {
    const before = await readdir(dir);
    const { isError, text } = await exportKit({ name: "refused", ...args });
    expect(isError).toBe(true);
    expect(text).toMatch(pattern);
    expect(await readdir(dir)).toEqual(before);
  });
});
