import { Resvg } from "@resvg/resvg-wasm";

type Node = { name: string; attrs: Record<string, string>; children: Node[] };
type Matrix = [number, number, number, number, number, number];
type Segment = { op: "M" | "L" | "C" | "Z"; pts: number[] };
type Content = {
  ops: string[];
  gs: Map<string, number>;
  xo: Map<string, number>;
};
type Context = {
  clips: Map<string, Node>;
  addObject: (body: string) => number;
  graphicsState: (ca: number, CA: number) => { name: string; num: number };
  formCount: number;
};

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const PAINT_ATTRS = [
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "paint-order",
  "visibility",
];
const COMMON_ATTRS = ["id", "shape-rendering", "isolation", "mix-blend-mode"];
const PATH_ATTRS = ["d", "transform", ...PAINT_ATTRS, ...COMMON_ATTRS];
const GROUP_ATTRS = ["transform", "opacity", "clip-path", ...COMMON_ATTRS];
const CLIP_ATTRS = ["transform", "clip-path", "clipPathUnits", "id"];
const CLIP_CHILD_ATTRS = [
  "d",
  "transform",
  "fill",
  "stroke",
  "fill-rule",
  "clip-rule",
  "visibility",
  ...COMMON_ATTRS,
];
const CAPS = { butt: 0, round: 1, square: 2 } as const;
const JOINS = { miter: 0, round: 1, bevel: 2 } as const;
const HUGE = 1_000_000;

const n = (v: number) => String(Math.round(v * 10_000) / 10_000);

function checkAttrs(node: Node, allowed: string[]) {
  for (const [name, value] of Object.entries(node.attrs)) {
    if (name === "mix-blend-mode" && value === "normal") continue;
    if (name === "isolation" && value === "auto") continue;
    if (!allowed.includes(name) || name === "mix-blend-mode") {
      throw new Error(
        `The SVG uses ${name}="${value}" on <${node.name}>, which the PDF does not support.`,
      );
    }
  }
}

function parseXml(source: string): Node {
  const root: Node = { name: "", attrs: {}, children: [] };
  const stack = [root];
  const token =
    /<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>|<[?!][^>]*>|([^<]+)/g;
  for (const m of source.matchAll(token)) {
    const [, closing, name, rawAttrs, selfClosing, text] = m;
    if (text !== undefined) {
      if (text.trim()) throw new Error("The SVG contains text content.");
    } else if (name === undefined) {
    } else if (closing) {
      stack.pop();
    } else {
      const attrs: Record<string, string> = {};
      for (const a of (rawAttrs ?? "").matchAll(/([\w:.-]+)="([^"]*)"/g)) {
        attrs[a[1] as string] = a[2] as string;
      }
      const node: Node = { name, attrs, children: [] };
      stack.at(-1)?.children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  const svg = root.children[0];
  if (svg?.name !== "svg") throw new Error("The input is not an SVG.");
  return svg;
}

function multiply(p: Matrix, c: Matrix): Matrix {
  return [
    p[0] * c[0] + p[2] * c[1],
    p[1] * c[0] + p[3] * c[1],
    p[0] * c[2] + p[2] * c[3],
    p[1] * c[2] + p[3] * c[3],
    p[0] * c[4] + p[2] * c[5] + p[4],
    p[1] * c[4] + p[3] * c[5] + p[5],
  ];
}

function parseTransform(value: string | undefined): Matrix {
  if (value === undefined) return IDENTITY;
  const m = /^matrix\(([^)]*)\)$/.exec(value.trim());
  const v = m?.[1]
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (v?.length !== 6 || v.some((x) => !Number.isFinite(x))) {
    throw new Error(
      `The SVG uses transform="${value}", which is not a matrix.`,
    );
  }
  return v as Matrix;
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const v = Number(value);
  if (!Number.isFinite(v))
    throw new Error(`The SVG has the number "${value}".`);
  return v;
}

const opacity = (value: string | undefined) =>
  Math.min(1, Math.max(0, parseNumber(value, 1)));

export function parsePath(d: string): Segment[] {
  const segments: Segment[] = [];
  const arity = { M: 2, L: 2, C: 6, Q: 4, Z: 0 };
  const tokens = d.match(/[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  let start: [number, number] = [0, 0];
  let current: [number, number] = [0, 0];
  let i = 0;
  while (tokens && i < tokens.length) {
    let command = tokens[i++]?.toUpperCase() as keyof typeof arity;
    if (!(command in arity) || tokens[i - 1] !== command) {
      throw new Error(
        `The SVG path uses "${tokens[i - 1]}", not M, L, C, Q or Z.`,
      );
    }
    if (command === "Z") {
      segments.push({ op: "Z", pts: [] });
      current = start;
      continue;
    }
    do {
      const a = tokens.slice(i, i + arity[command]).map(Number);
      if (a.length !== arity[command] || a.some((x) => !Number.isFinite(x))) {
        throw new Error("The SVG path data is malformed.");
      }
      i += arity[command];
      const [x0, y0] = current;
      if (command === "M") {
        segments.push({ op: "M", pts: a });
        start = [a[0] as number, a[1] as number];
        current = start;
        command = "L";
      } else if (command === "L") {
        segments.push({ op: "L", pts: a });
        current = [a[0] as number, a[1] as number];
      } else if (command === "C") {
        segments.push({ op: "C", pts: a });
        current = [a[4] as number, a[5] as number];
      } else {
        const [qx, qy, x, y] = a as [number, number, number, number];
        segments.push({
          op: "C",
          pts: [
            x0 + (2 / 3) * (qx - x0),
            y0 + (2 / 3) * (qy - y0),
            x + (2 / 3) * (qx - x),
            y + (2 / 3) * (qy - y),
            x,
            y,
          ],
        });
        current = [x, y];
      }
    } while (i < tokens.length && !/^[A-Za-z]$/.test(tokens[i] as string));
  }
  return segments;
}

function transformed(segments: Segment[], m: Matrix): Segment[] {
  return segments.map(({ op, pts }) => ({
    op,
    pts: pts.map((v, i) =>
      i % 2 === 0
        ? m[0] * v + m[2] * (pts[i + 1] as number) + m[4]
        : m[1] * (pts[i - 1] as number) + m[3] * v + m[5],
    ),
  }));
}

const pathOps = (segments: Segment[]) =>
  segments
    .map(({ op, pts }) => {
      const args = pts.map(n).join(" ");
      return { M: `${args} m`, L: `${args} l`, C: `${args} c`, Z: "h" }[op];
    })
    .join("\n");

function signedArea(segments: Segment[]): number {
  let area = 0;
  let from: number[] = [0, 0];
  let start: number[] = [0, 0];
  for (const { op, pts } of segments) {
    if (op === "M") start = from = pts;
    const to = op === "Z" ? start : pts.slice(-2);
    if (op !== "M") {
      area += (from[0] as number) * (to[1] as number);
      area -= (to[0] as number) * (from[1] as number);
      from = to;
    }
  }
  return area;
}

function color(value: string): string {
  if (value.startsWith("url(")) {
    throw new Error(
      "The SVG has a gradient or pattern, which the PDF does not support.",
    );
  }
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  const hex = m?.[1];
  if (!hex)
    throw new Error(`The SVG uses the paint "${value}", not a hex colour.`);
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  return [0, 2, 4]
    .map((i) => n(Number.parseInt(full.slice(i, i + 2), 16) / 255))
    .join(" ");
}

function clipOps(reference: string, ctx: Context, depth = 0): string {
  const id = /^url\(#([^)]+)\)$/.exec(reference.trim())?.[1];
  const clip = id === undefined ? undefined : ctx.clips.get(id);
  if (!clip || depth > 16) {
    throw new Error(
      `The SVG has clip-path="${reference}", which has no clipPath.`,
    );
  }
  checkAttrs(clip, CLIP_ATTRS);
  if (
    clip.attrs.clipPathUnits &&
    clip.attrs.clipPathUnits !== "userSpaceOnUse"
  ) {
    throw new Error("The SVG has a clipPath in objectBoundingBox units.");
  }
  const nested = clip.attrs["clip-path"];
  const out = nested ? [clipOps(nested, ctx, depth + 1)] : [];
  const base = parseTransform(clip.attrs.transform);

  const shapes: { segments: Segment[]; evenOdd: boolean }[] = [];
  for (const child of clip.children) {
    if (child.name !== "path") {
      throw new Error(`The SVG has <${child.name}> in a clipPath.`);
    }
    checkAttrs(child, CLIP_CHILD_ATTRS);
    if (child.attrs.visibility === "hidden") continue;
    shapes.push({
      segments: transformed(
        parsePath(child.attrs.d ?? ""),
        multiply(base, parseTransform(child.attrs.transform)),
      ),
      evenOdd:
        (child.attrs["clip-rule"] ?? child.attrs["fill-rule"]) === "evenodd",
    });
  }
  if (shapes.length > 1) {
    const signs = new Set(shapes.map((s) => Math.sign(signedArea(s.segments))));
    if (shapes.some((s) => s.evenOdd) || signs.size > 1) {
      throw new Error(
        "The SVG has a clipPath of several shapes that a PDF cannot union.",
      );
    }
  }
  const body = shapes.map((s) => pathOps(s.segments)).join("\n");
  out.push(`${body || "0 0 0 0 re"}\n${shapes[0]?.evenOdd ? "W*" : "W"} n`);
  return out.join("\n");
}

function drawPath(node: Node, ctx: Context, out: Content) {
  checkAttrs(node, PATH_ATTRS);
  const a = node.attrs;
  if (a.visibility === "hidden" || a.visibility === "collapse") return;
  const segments = parsePath(a.d ?? "");
  if (segments.length === 0) return;

  const fillPaint = a.fill ?? "#000000";
  const strokePaint = a.stroke ?? "none";
  const width = parseNumber(a["stroke-width"], 1);
  const ops: string[] = [];
  const path = pathOps(segments);

  const fill = () => {
    if (fillPaint === "none") return;
    const gs = ctx.graphicsState(opacity(a["fill-opacity"]), 1);
    out.gs.set(gs.name, gs.num);
    ops.push(
      `/${gs.name} gs`,
      `${color(fillPaint)} rg`,
      path,
      a["fill-rule"] === "evenodd" ? "f*" : "f",
    );
  };
  const stroke = () => {
    if (strokePaint === "none" || width <= 0) return;
    const gs = ctx.graphicsState(1, opacity(a["stroke-opacity"]));
    out.gs.set(gs.name, gs.num);
    const cap = a["stroke-linecap"] ?? "butt";
    const join = a["stroke-linejoin"] ?? "miter";
    if (!(cap in CAPS) || !(join in JOINS)) {
      throw new Error(
        `The SVG uses stroke-linecap "${cap}" and stroke-linejoin "${join}".`,
      );
    }
    ops.push(
      `/${gs.name} gs`,
      `${color(strokePaint)} RG`,
      `${n(width)} w`,
      `${CAPS[cap as keyof typeof CAPS]} J`,
      `${JOINS[join as keyof typeof JOINS]} j`,
      `${n(parseNumber(a["stroke-miterlimit"], 4))} M`,
      dash(a["stroke-dasharray"], a["stroke-dashoffset"]),
      path,
      "S",
    );
  };

  if (a["paint-order"] === "stroke") {
    stroke();
    fill();
  } else {
    fill();
    stroke();
  }
  if (ops.length === 0) return;
  const matrix = parseTransform(a.transform);
  out.ops.push("q", `${matrix.map(n).join(" ")} cm`, ...ops, "Q");
}

function dash(array: string | undefined, offset: string | undefined): string {
  if (array === undefined || array === "none") return "[] 0 d";
  const values = array
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const total = values.reduce((sum, v) => sum + v, 0);
  if (values.some((v) => !Number.isFinite(v) || v < 0)) {
    throw new Error(`The SVG has stroke-dasharray="${array}".`);
  }
  if (total <= 0) return "[] 0 d";
  const period = values.length % 2 ? total * 2 : total;
  const phase = ((parseNumber(offset, 0) % period) + period) % period || 0;
  return `[${values.map(n).join(" ")}] ${n(phase)} d`;
}

function draw(nodes: Node[], ctx: Context, out: Content) {
  for (const node of nodes) {
    if (node.name === "path") drawPath(node, ctx, out);
    else if (node.name === "g") drawGroup(node, ctx, out);
    else {
      throw new Error(
        `The SVG has <${node.name}>, which the PDF does not support.`,
      );
    }
  }
}

function resources(c: Content): string {
  const entries = (map: Map<string, number>) =>
    [...map].map(([name, num]) => `/${name} ${num} 0 R`).join(" ");
  return (
    `<< ${c.gs.size ? `/ExtGState << ${entries(c.gs)} >>` : ""} ` +
    `${c.xo.size ? `/XObject << ${entries(c.xo)} >>` : ""} >>`
  );
}

const emptyContent = (): Content => ({
  ops: [],
  gs: new Map(),
  xo: new Map(),
});

const streamBody = (dict: string, text: string) =>
  `<< ${dict} /Length ${text.length} >>\nstream\n${text}\nendstream`;

function drawGroup(node: Node, ctx: Context, out: Content) {
  checkAttrs(node, GROUP_ATTRS);
  const alpha = opacity(node.attrs.opacity);
  const matrix = parseTransform(node.attrs.transform);
  out.ops.push("q", `${matrix.map(n).join(" ")} cm`);
  const reference = node.attrs["clip-path"];
  if (reference) out.ops.push(clipOps(reference, ctx));

  if (alpha < 1) {
    const inner = emptyContent();
    draw(node.children, ctx, inner);
    const name = `Fm${++ctx.formCount}`;
    const num = ctx.addObject(
      streamBody(
        `/Type /XObject /Subtype /Form /BBox [-${HUGE} -${HUGE} ${HUGE} ${HUGE}] ` +
          `/Group << /S /Transparency /I true >> /Resources ${resources(inner)}`,
        inner.ops.join("\n"),
      ),
    );
    const gs = ctx.graphicsState(alpha, alpha);
    out.gs.set(gs.name, gs.num);
    out.xo.set(name, num);
    out.ops.push(`/${gs.name} gs`, `/${name} Do`);
  } else {
    draw(node.children, ctx, out);
  }
  out.ops.push("Q");
}

function collectClips(nodes: Node[], clips: Map<string, Node>) {
  for (const node of nodes) {
    if (node.name === "clipPath" && node.attrs.id !== undefined) {
      clips.set(node.attrs.id, node);
    } else if (/Gradient$|^pattern$/.test(node.name)) {
      throw new Error(
        "The SVG has a gradient or pattern, which the PDF does not support.",
      );
    } else {
      throw new Error(
        `The SVG has <${node.name}> in <defs>, which the PDF does not support.`,
      );
    }
  }
}

/** Throws on gradients and on anything resvg leaves that a plain vector PDF can't draw. */
export function toPdf(svg: string): Uint8Array {
  const resvg = new Resvg(svg);
  let normalized: string;
  try {
    normalized = resvg.toString();
  } finally {
    resvg.free();
  }
  const root = parseXml(normalized);
  const box = (root.attrs.viewBox ?? "").trim().split(/\s+/).map(Number);
  const [minX, minY, width, height] = box as [number, number, number, number];
  if (
    box.length !== 4 ||
    box.some((v) => !Number.isFinite(v)) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error("The SVG has no usable viewBox.");
  }

  const objects: string[] = ["", "", "", ""];
  const gstates = new Map<string, { name: string; num: number }>();
  const ctx: Context = {
    clips: new Map(),
    formCount: 0,
    addObject: (body) => objects.push(body),
    graphicsState: (ca, CA) => {
      const key = `${n(ca)} ${n(CA)}`;
      let entry = gstates.get(key);
      if (!entry) {
        entry = {
          name: `GS${gstates.size + 1}`,
          num: objects.push(`<< /Type /ExtGState /ca ${n(ca)} /CA ${n(CA)} >>`),
        };
        gstates.set(key, entry);
      }
      return entry;
    },
  };

  const page = emptyContent();
  page.ops.push(`1 0 0 -1 ${n(-minX)} ${n(height + minY)} cm`);
  const body: Node[] = [];
  for (const node of root.children) {
    if (node.name === "defs") collectClips(node.children, ctx.clips);
    else body.push(node);
  }
  draw(body, ctx, page);

  objects[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[1] = "<< /Type /Pages /Kids [3 0 R] /Count 1 >>";
  objects[2] =
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(width)} ${n(height)}] ` +
    `/Contents 4 0 R /Resources ${resources(page)} >>`;
  objects[3] = streamBody("", page.ops.join("\n"));

  let text = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n";
  const offsets = objects.map((body, i) => {
    const offset = text.length;
    text += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = text.length;
  text +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}
