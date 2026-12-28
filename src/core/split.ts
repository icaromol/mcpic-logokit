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

function pieces(tag: string): string[] {
  const d = /\sd="([^"]*)"/.exec(tag)?.[1];
  const subpaths = d?.match(/M[^M]*/g);
  if (!d || !subpaths || subpaths.length < 2) return [tag];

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

  const owner = new Map<number, number>();
  const outsideIn = [...contours.entries()].sort(
    (a, b) => a[1].parents.length - b[1].parents.length,
  );
  for (const [i, c] of outsideIn) {
    const outside = winding(c.parents);
    const inside = outside + (evenOdd ? 1 : Math.sign(c.area));
    if (filled(outside) && !filled(inside)) {
      const holder = c.parents.findLast((j) => !owner.has(j));
      if (holder !== undefined) owner.set(i, holder);
    }
  }

  const out: string[] = [];
  for (const [i] of contours.entries()) {
    if (owner.has(i)) continue;
    const own = contours
      .flatMap((c, j) => (j === i || owner.get(j) === i ? [c.text] : []))
      .join(" ");
    const piece = tag.replace(/\sd="[^"]*"/, ` d="${own}"`);
    out.push(out.length === 0 ? piece : piece.replace(/\sid="[^"]*"/, ""));
  }
  return out;
}

/** Writes each separate piece of a path (an outer contour with its own holes) as its own `<path>`. */
export function splitPaths(body: string): string {
  return body.replace(PATH_TAG, (tag) => pieces(tag).join(""));
}
