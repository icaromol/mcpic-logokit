import { parsePath } from "./pdf.ts";

type Point = [number, number];
type Contour = {
  text: string;
  points: Point[];
  area: number;
  /** Contours that enclose this one, innermost last. */
  parents: number[];
};

const PATH_TAG = /<path\b[^>]*>/g;
const CURVE_STEPS = 8;

function flatten(d: string): Point[] {
  const points: Point[] = [];
  let at: Point = [0, 0];
  for (const { op, pts } of parsePath(d)) {
    if (op === "C") {
      const [x1, y1, x2, y2, x, y] = pts as [
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      for (let i = 1; i <= CURVE_STEPS; i++) {
        const t = i / CURVE_STEPS;
        const u = 1 - t;
        points.push([
          u ** 3 * at[0] + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x,
          u ** 3 * at[1] + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y,
        ]);
      }
      at = [x, y];
    } else if (op !== "Z") {
      at = [pts[0] as number, pts[1] as number];
      points.push(at);
    }
  }
  return points;
}

function areaOf(points: Point[]): number {
  let area = 0;
  for (const [i, [x0, y0]] of points.entries()) {
    const [x1, y1] = points[(i + 1) % points.length] as Point;
    area += x0 * y1 - x1 * y0;
  }
  return area / 2;
}

function contains(points: Point[], [x, y]: Point): boolean {
  let inside = false;
  for (const [i, [x0, y0]] of points.entries()) {
    const [x1, y1] = points[(i + 1) % points.length] as Point;
    if (y0 > y !== y1 > y && x < x0 + ((y - y0) * (x1 - x0)) / (y1 - y0)) {
      inside = !inside;
    }
  }
  return inside;
}

type Bounds = [number, number, number, number];
type Edge = [Point, Point];

function boundsOf(points: Point[]): Bounds {
  const bounds: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) {
    bounds[0] = Math.min(bounds[0], x);
    bounds[1] = Math.min(bounds[1], y);
    bounds[2] = Math.max(bounds[2], x);
    bounds[3] = Math.max(bounds[3], y);
  }
  return bounds;
}

const meet = (a: Bounds, b: Bounds) =>
  a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

const side = ([ax, ay]: Point, [bx, by]: Point, [x, y]: Point) => {
  const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
  return Math.abs(cross) < 1e-9 ? 0 : Math.sign(cross);
};

/** Whether the two outlines cross or touch. */
function crosses(a: Point[], b: Point[]): boolean {
  const boxA = boundsOf(a);
  const boxB = boundsOf(b);
  if (!meet(boxA, boxB)) return false;
  const near = (points: Point[], box: Bounds) =>
    points
      .map((p, i): Edge => [p, points[(i + 1) % points.length] as Point])
      .filter((edge) => meet(boundsOf(edge), box));
  const others = near(b, boxA);
  return near(a, boxB).some((e) =>
    others.some(
      (f) =>
        meet(boundsOf(e), boundsOf(f)) &&
        side(...e, f[0]) * side(...e, f[1]) <= 0 &&
        side(...f, e[0]) * side(...f, e[1]) <= 0,
    ),
  );
}

/** Ids of gradients sized by the box of the shape that uses them: splitting the shape would change them. */
function boxGradients(defs: string): Set<string> {
  const tags = defs.match(/<(?:linear|radial)Gradient\b[^>]*>/g) ?? [];
  return new Set(
    tags
      .filter((tag) => !tag.includes('gradientUnits="userSpaceOnUse"'))
      .map((tag) => /\sid="([^"]*)"/.exec(tag)?.[1] ?? ""),
  );
}

function pieces(tag: string, boxed: Set<string>): string[] {
  const d = /\sd="([^"]*)"/.exec(tag)?.[1];
  const subpaths = d?.match(/M[^M]*/g);
  if (!d || !subpaths || subpaths.length < 2) return [tag];
  const paints = tag.matchAll(/\s(?:fill|stroke)="url\(#([^)"]*)\)/g);
  if ([...paints].some((paint) => boxed.has(paint[1] ?? ""))) return [tag];
  const evenOdd = /\sfill-rule="evenodd"/.test(tag);
  const contours = subpaths.map((text): Contour => {
    const points = flatten(text);
    return { text: text.trim(), points, area: areaOf(points), parents: [] };
  });
  for (const [i, inner] of contours.entries()) {
    const start = inner.points[0];
    if (!start) continue;
    inner.parents = contours
      .flatMap((outer, j) =>
        j !== i &&
        Math.abs(outer.area) > Math.abs(inner.area) &&
        contains(outer.points, start)
          ? [j]
          : [],
      )
      .sort(
        (a, b) =>
          Math.abs(contours[b]?.area ?? 0) - Math.abs(contours[a]?.area ?? 0),
      );
  }

  const winding = (indexes: number[]) =>
    indexes.reduce(
      (sum, j) => sum + (evenOdd ? 1 : Math.sign(contours[j]?.area ?? 0)),
      0,
    );
  const filled = (w: number) => (evenOdd ? w % 2 !== 0 : w !== 0);

  // Contours whose fill interacts stay in one path: one drawn over filled ground, or two that cross.
  const group = contours.map((_, i) => i);
  const root = (i: number): number => {
    const up = group[i] as number;
    if (up === i) return i;
    group[i] = root(up);
    return group[i] as number;
  };
  const join = (i: number, j: number) => {
    group[root(i)] = root(j);
  };
  for (const [i, c] of contours.entries()) {
    const parent = c.parents.at(-1);
    if (parent !== undefined && filled(winding(c.parents))) join(i, parent);
  }
  for (const [i, a] of contours.entries()) {
    for (let j = i + 1; j < contours.length; j++) {
      if (root(i) !== root(j) && crosses(a.points, contours[j]?.points ?? []))
        join(i, j);
    }
  }

  const joined = new Map<number, string[]>();
  for (const [i, c] of contours.entries()) {
    const own = joined.get(root(i));
    if (own) own.push(c.text);
    else joined.set(root(i), [c.text]);
  }
  return [...joined.values()].map((own, i) => {
    const piece = tag.replace(/\sd="[^"]*"/, ` d="${own.join(" ")}"`);
    return i === 0 ? piece : piece.replace(/\sid="[^"]*"/, "");
  });
}

/**
 * Writes each separate piece of a path (contours whose fill does not interact) as its own `<path>`.
 * `defs` holds the gradients the paths may use.
 */
export function splitPaths(body: string, defs = ""): string {
  const boxed = boxGradients(defs);
  return body.replace(PATH_TAG, (tag) => pieces(tag, boxed).join(""));
}
