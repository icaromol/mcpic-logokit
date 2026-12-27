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
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { tools } from "./tools.ts";

// Runs right before the export creates a file or folder, to play another writer
// or a failing disk.
const fault = vi.hoisted(() => ({
  before: undefined as ((path: string) => Promise<void>) | undefined,
  partial: undefined as string | undefined,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  const diskFull = async (path: string) => {
    await real.writeFile(path, "PK");
    throw new Error("disk full");
  };
  return {
    ...real,
    mkdir: (async (path, options) => {
      await fault.before?.(String(path));
      return real.mkdir(path, options);
    }) as typeof real.mkdir,
    writeFile: (async (path, data, options) => {
      if (typeof options !== "object" || options?.flag !== "wx") {
        return real.writeFile(path, data, options);
      }
      await fault.before?.(String(path));
      if (path !== fault.partial) return real.writeFile(path, data, options);
      await real.writeFile(path, "", options);
      return diskFull(String(path));
    }) as typeof real.writeFile,
    open: (async (path, flags, mode) => {
      if (flags === "wx") await fault.before?.(String(path));
      const handle = await real.open(path, flags, mode);
      if (path === fault.partial) {
        handle.writeFile = () => diskFull(String(path));
      }
      return handle;
    }) as typeof real.open,
  };
});

const icon = fileURLToPath(
  new URL("../../fixtures/editor-export.svg", import.meta.url),
);

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "logokit-cleanup-"));
});

afterEach(() => {
  fault.before = undefined;
  fault.partial = undefined;
});

afterAll(() => rm(dir, { recursive: true, force: true }));

async function exportKit(outputDir: string) {
  const result = await tools[0]?.run({
    icon_path: icon,
    output_dir: outputDir,
    name: "kit",
  });
  return { isError: result?.isError, text: result?.content[0]?.text ?? "" };
}

/** Runs `action` once, the first time the export is about to create `target`. */
function when(target: string, action: () => Promise<unknown>) {
  let done = false;
  fault.before = async (path) => {
    if (done || path !== target) return;
    done = true;
    await action();
  };
}

const list = async (path: string) =>
  (await readdir(path, { recursive: true })).sort();

describe("logokit_export cleanup", () => {
  test("keeps a zip that another writer created first", async () => {
    const out = join(dir, "zip-race");
    await mkdir(out);
    const zip = join(out, "kit.zip");
    when(zip, () => writeFile(zip, "theirs"));

    const { isError, text } = await exportKit(out);

    expect(isError).toBe(true);
    expect(text).toMatch(/EEXIST/);
    expect(await readFile(zip, "utf8")).toBe("theirs");
    expect(await list(out)).toEqual(["kit.zip"]);
  });

  test("keeps what others put in a new output_dir and in the kit folder", async () => {
    const out = join(dir, "shared");
    const zip = join(out, "kit.zip");
    when(zip, async () => {
      await writeFile(join(out, "other.txt"), "theirs");
      await writeFile(join(out, "kit", "note.txt"), "theirs");
      await writeFile(zip, "theirs");
    });

    const { isError } = await exportKit(out);

    expect(isError).toBe(true);
    expect(await list(out)).toEqual(
      ["kit", join("kit", "note.txt"), "kit.zip", "other.txt"].sort(),
    );
  });

  test("leaves a kit folder that another call created first", async () => {
    const out = join(dir, "folder-race");
    const kit = join(out, "kit");
    when(kit, async () => {
      await mkdir(out, { recursive: true });
      await mkdir(kit);
      await writeFile(join(kit, "note.txt"), "theirs");
    });

    const { isError } = await exportKit(out);

    expect(isError).toBe(true);
    expect(await list(out)).toEqual(["kit", join("kit", "note.txt")]);
  });

  test("removes its own partial zip and kit folder", async () => {
    const out = join(dir, "partial");
    await mkdir(out);
    fault.partial = join(out, "kit.zip");

    const { isError, text } = await exportKit(out);

    expect(isError).toBe(true);
    expect(text).toBe("disk full");
    expect(await list(out)).toEqual([]);
  });
});
