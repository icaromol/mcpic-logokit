import { lstat, mkdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { zipSync } from "fflate";
import { buildKit } from "../core/kit.ts";
import { loadCodecs } from "./codecs.ts";
import { type Input, readInput } from "./input.ts";
import type { ToolDefinition, ToolResult } from "./tool.ts";

const NAME = /^(?!\.+$)[A-Za-z0-9._-]+$/;

const text = (value: string, isError = false): ToolResult => ({
  content: [{ type: "text", text: value }],
  ...(isError ? { isError } : {}),
});

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

function stringArg(
  args: Record<string, unknown>,
  key: string,
  required: boolean,
): string | undefined {
  const value = args[key];
  if (value === undefined || value === "") {
    if (required) throw new Error(`${key} is required.`);
    return undefined;
  }
  if (typeof value !== "string") throw new Error(`${key} must be a string.`);
  return value;
}

async function run(args: Record<string, unknown>): Promise<ToolResult> {
  try {
    const iconPath = stringArg(args, "icon_path", true) as string;
    const wordmarkPath = stringArg(args, "wordmark_path", false);
    const outputDir = stringArg(args, "output_dir", true) as string;
    const name =
      stringArg(args, "name", false) ?? basename(iconPath, extname(iconPath));
    if (!NAME.test(name)) {
      throw new Error(
        `The name "${name}" is not valid: use only letters, digits, ".", "_" and "-".`,
      );
    }
    if (!isAbsolute(outputDir)) {
      throw new Error(`The path must be absolute: ${outputDir}`);
    }

    const kitDir = join(outputDir, name);
    const zipPath = `${kitDir}.zip`;
    for (const path of [kitDir, zipPath]) {
      if (await exists(path)) {
        throw new Error(`${path} already exists: nothing was overwritten.`);
      }
    }

    const removal = args.remove_background ?? true;
    if (typeof removal !== "boolean") {
      throw new Error("remove_background must be true or false.");
    }

    await loadCodecs();
    const options = { removeBackground: removal };
    const icon = await readInput(iconPath, options);
    const wordmark: Input | undefined = wordmarkPath
      ? await readInput(wordmarkPath, options)
      : undefined;
    const kit = await buildKit({
      name,
      icon: icon.svg,
      wordmark: wordmark?.svg,
    });
    if (icon.removedBackground || wordmark?.removedBackground) {
      kit.warnings.push(
        "The flat background was removed. The same colour enclosed by the logo, such as the inside of letters, was removed too: check the colour versions.",
      );
    }

    const zip = zipSync(
      Object.fromEntries(kit.files.map((f) => [`${name}/${f.path}`, f.data])),
    );

    let created: string | undefined;
    let zipWritten = false;
    try {
      created = await mkdir(kitDir, { recursive: true });
      for (const file of kit.files) {
        const target = join(kitDir, file.path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, file.data, { flag: "wx" });
      }
      zipWritten = true;
      await writeFile(zipPath, zip, { flag: "wx" });
    } catch (error) {
      if (created) await rm(created, { recursive: true, force: true });
      if (zipWritten) await rm(zipPath, { force: true });
      throw error;
    }

    return text(
      JSON.stringify({
        output_dir: kitDir,
        zip: zipPath,
        files: kit.files.length,
        warnings: kit.warnings,
      }),
    );
  } catch (error) {
    return text(error instanceof Error ? error.message : String(error), true);
  }
}

export const tools: ToolDefinition[] = [
  {
    name: "logokit_export",
    title: "Export a brand kit",
    description:
      "Builds a brand kit from an SVG, PNG or JPEG icon and an optional wordmark (PNG and JPEG input is experimental): SVG, PNG, WebP and PDF in every layout and colour scheme, a favicon, app icons and a social preview, plus a zip. Runs offline and never overwrites.",
    inputSchema: {
      type: "object",
      properties: {
        icon_path: {
          type: "string",
          description: "Absolute path to the icon: an SVG, a PNG or a JPEG.",
        },
        wordmark_path: {
          type: "string",
          description:
            "Absolute path to the wordmark SVG, with the text converted to outlines. Optional: without it the kit has only the icon layout.",
        },
        output_dir: {
          type: "string",
          description:
            "Absolute path of the folder to write into. The kit goes to <output_dir>/<name>/ and <output_dir>/<name>.zip.",
        },
        remove_background: {
          type: "boolean",
          description:
            "Remove the flat background of an opaque PNG or JPEG. Default true; when false, opaque images are refused.",
        },
        name: {
          type: "string",
          description:
            "Kit and file name: letters, digits, '.', '_' and '-'. Defaults to the icon file name without its extension.",
        },
      },
      required: ["icon_path", "output_dir"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
    run,
  },
];
