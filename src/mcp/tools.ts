import { lstat, mkdir, open, rm, rmdir } from "node:fs/promises";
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

// Records the file as ours only after the exclusive creation, so a failed or
// partial write is cleaned up and someone else's file never is.
async function createFile(path: string, data: Uint8Array, created: string[]) {
  const handle = await open(path, "wx");
  created.push(path);
  try {
    await handle.writeFile(data);
  } finally {
    await handle.close();
  }
}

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

function booleanArg(args: Record<string, unknown>, key: string): boolean {
  const value = args[key] ?? true;
  if (typeof value !== "boolean")
    throw new Error(`${key} must be true or false.`);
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

    const removal = booleanArg(args, "remove_background");
    const withoutLabel = booleanArg(args, "without_label");
    const perLetterColors = booleanArg(args, "per_letter_colors");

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
      withoutLabel,
      perLetterColors,
    });
    if (icon.removedBackground || wordmark?.removedBackground) {
      kit.warnings.push(
        "The flat background was removed. The same colour enclosed by the logo, such as the inside of letters, was removed too: check the colour versions.",
      );
    }

    const zip = zipSync(
      Object.fromEntries(kit.files.map((f) => [`${name}/${f.path}`, f.data])),
    );

    const files: string[] = [];
    const folders = new Set<string>();
    try {
      await mkdir(outputDir, { recursive: true });
      // Not recursive: fails if another call created the folder first.
      await mkdir(kitDir);
      folders.add(kitDir);
      for (const file of kit.files) {
        const target = join(kitDir, file.path);
        for (let d = dirname(target); d !== kitDir; d = dirname(d)) {
          folders.add(d);
        }
        await mkdir(dirname(target), { recursive: true });
        await createFile(target, file.data, files);
      }
      await createFile(zipPath, zip, files);
    } catch (error) {
      for (const path of files) {
        await rm(path, { force: true }).catch(() => {});
      }
      // Deepest first. rmdir keeps any folder that holds someone else's file,
      // and output_dir is never removed: it may be shared.
      for (const path of [...folders].sort((a, b) => b.length - a.length)) {
        await rmdir(path).catch(() => {});
      }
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
      "Builds a brand kit from an SVG, PNG or JPEG icon and an optional wordmark (PNG and JPEG input is experimental): SVG, PNG, WebP and PDF in every layout and colour scheme (a logo with a label behind its content also gets white-noplate and black-noplate: the label dropped, the content kept), a favicon, app icons and a social preview, plus a zip. Runs offline and never overwrites.",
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
        without_label: {
          type: "boolean",
          description:
            "For a logo with a label behind its content, also write the white-noplate and black-noplate versions (label dropped, content kept). Default true; when false, they are not made.",
        },
        per_letter_colors: {
          type: "boolean",
          description:
            "Split paths so each letter or shape gets its own colour in the colour versions. Default true; when false, each path gets one colour, which is faster on complex logos.",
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
