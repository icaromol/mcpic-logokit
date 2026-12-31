export const SOLID_ALPHA = 128;
/** Colour distance past which two neighbouring pixels belong to different regions. */
const REGION_STEP = 60;
/** A plate's silhouette (holes filled) must fill this much of its convex hull: a circle, box, shield or tag. */
const PLATE_SOLIDITY = 0.9;
/** ...and this much of the painted bounding box: letter bowls and dots are too small. */
const PLATE_EXTENT = 0.1;
/** Share of the silhouette covered by other-coloured content: meaningful, but not nearly all of it. */
const CONTENT_MIN = 0.06;
const CONTENT_MAX = 0.8;

const FOUR = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
const EIGHT = [...FOUR, [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

export type Regions = {
  /** Per pixel: how many different-coloured regions lie between it and the outside. */
  depth: Uint8Array;
  /** 1 inside the silhouette of a plate, content included. */
  plate: Uint8Array;
};

/**
 * Nesting of the colour regions of a rendered picture. `pixels` is RGBA as resvg renders it, premultiplied.
 * Depth 0 touches the transparency around it or the canvas edge; crossing into a clearly different colour goes one
 * deeper. A see-through hole that a single region encloses (an eye, a counter) is part of the drawing, not the
 * outside: inside a plate it counts one level deeper than that region, so cutting the region leaves the hole inked.
 * A colour region is a plate when its silhouette (holes filled) is a simple solid shape, takes a relevant share of
 * the painted bounding box and encloses a meaningful but not overwhelming share of other-coloured content.
 * Islands (connected opaque pixels) without a plate are all depth 0.
 */
export function findRegions(
  pixels: Uint8Array,
  width: number,
  height: number,
): Regions {
  const size = width * height;
  const solid = new Uint8Array(size);
  const color = new Uint8Array(size * 3);
  for (let p = 0; p < size; p++) {
    const alpha = pixels[p * 4 + 3] ?? 0;
    if (alpha < SOLID_ALPHA) continue;
    solid[p] = 1;
    for (let c = 0; c < 3; c++) {
      color[p * 3 + c] = Math.min(
        255,
        Math.round(((pixels[p * 4 + c] ?? 0) * 255) / alpha),
      );
    }
  }

  const distance = (a: number, b: number) =>
    Math.hypot(
      (color[a * 3] ?? 0) - (color[b * 3] ?? 0),
      (color[a * 3 + 1] ?? 0) - (color[b * 3 + 1] ?? 0),
      (color[a * 3 + 2] ?? 0) - (color[b * 3 + 2] ?? 0),
    );
  const around = (
    p: number,
    offsets: readonly (readonly [number, number])[],
    visit: (q: number) => void,
  ) => {
    const x = p % width;
    const y = (p - x) / width;
    for (const [dx, dy] of offsets) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
        visit(ny * width + nx);
      }
    }
  };

  // Core pixels sit in flat colour. The edge pixels of a shape blend two colours and are not core:
  // they are absorbed by the nearest region instead of forming levels of their own.
  const core = new Uint8Array(size);
  for (let p = 0; p < size; p++) {
    if (!solid[p]) continue;
    let flat = true;
    around(p, EIGHT, (q) => {
      if (solid[q] && distance(p, q) > REGION_STEP) flat = false;
    });
    core[p] = flat ? 1 : 0;
  }

  const label = new Int32Array(size).fill(-1);
  const stack = new Int32Array(size);
  let regions = 0;
  for (let seed = 0; seed < size; seed++) {
    if (!core[seed] || (label[seed] ?? 0) >= 0) continue;
    label[seed] = regions;
    let top = 0;
    stack[top++] = seed;
    while (top > 0) {
      const p = stack[--top] as number;
      around(p, FOUR, (q) => {
        if (core[q] && (label[q] ?? 0) < 0 && distance(p, q) <= REGION_STEP) {
          label[q] = regions;
          stack[top++] = q;
        }
      });
    }
    regions++;
  }

  // The see-through that reaches the canvas edge: the page around the drawing, as opposed to its holes.
  const page = new Uint8Array(size);
  const open: number[] = [];
  const reach = (p: number) => {
    if (solid[p] || page[p]) return;
    page[p] = 1;
    open.push(p);
  };
  for (let x = 0; x < width; x++) {
    reach(x);
    reach(size - width + x);
  }
  for (let p = 0; p < size; p += width) {
    reach(p);
    reach(p + width - 1);
  }
  for (const p of open) around(p, FOUR, reach);

  // Where two shapes end on the edge of the same hole, the blend between them can be flat enough to pass for a
  // region. Such a sliver never gets clear of the hole nor meets the page: the region beside it takes it. With none
  // beside it, it stays a region.
  const inner = new Uint8Array(regions);
  for (let p = 0; p < size; p++) {
    if (!core[p]) continue;
    let clear = true;
    let paged = false;
    around(p, EIGHT, (q) => {
      if (solid[q]) return;
      clear = false;
      if (page[q]) paged = true;
    });
    if (clear || paged) inner[label[p] ?? 0] = 1;
  }
  const flat = label.slice();

  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  const spread = () => {
    for (; head < tail; head++) {
      const p = queue[head] as number;
      around(p, FOUR, (q) => {
        if (solid[q] && (label[q] ?? 0) < 0) {
          label[q] = label[p] ?? -1;
          queue[tail++] = q;
        }
      });
    }
  };
  for (let p = 0; p < size; p++) {
    if (!core[p]) continue;
    if (inner[label[p] ?? 0]) queue[tail++] = p;
    else label[p] = -1;
  }
  spread();
  for (let p = 0; p < size; p++) {
    if (!core[p] || (label[p] ?? 0) >= 0) continue;
    label[p] = flat[p] ?? -1;
    queue[tail++] = p;
  }
  spread();

  const island = new Int32Array(size).fill(-1);
  const islandSize: number[] = [];
  for (let seed = 0; seed < size; seed++) {
    if (!solid[seed] || (island[seed] ?? 0) >= 0) continue;
    const id = islandSize.length;
    island[seed] = id;
    let count = 0;
    let top = 0;
    stack[top++] = seed;
    while (top > 0) {
      const p = stack[--top] as number;
      count++;
      around(p, FOUR, (q) => {
        if (solid[q] && (island[q] ?? 0) < 0) {
          island[q] = id;
          stack[top++] = q;
        }
      });
    }
    islandSize.push(count);
  }

  // Per transparent pixel: the only region around its hole, or -1 (open to the canvas edge, or between regions).
  const hole = new Int32Array(size).fill(-1);
  const seen = new Uint8Array(size);
  const counters: number[][] = [];
  for (let seed = 0; seed < size; seed++) {
    if (solid[seed] || seen[seed]) continue;
    seen[seed] = 1;
    let owner = -1;
    let enclosed = true;
    const members = [seed];
    for (const p of members) {
      const x = p % width;
      if (x === 0 || x === width - 1 || p < width || p >= size - width) {
        enclosed = false;
      }
      around(p, FOUR, (q) => {
        if (solid[q]) {
          const a = label[q] ?? -1;
          if (owner >= 0 && a !== owner) enclosed = false;
          owner = a;
        } else if (!seen[q]) {
          seen[q] = 1;
          members.push(q);
        }
      });
    }
    if (!enclosed || owner < 0) continue;
    for (const p of members) hole[p] = owner;
    counters.push(members);
  }

  const outside = new Uint8Array(regions);
  const next: number[][] = Array.from({ length: regions }, () => []);
  const linked = new Set<number>();
  const link = (a: number, b: number) => {
    const key = Math.min(a, b) * regions + Math.max(a, b);
    if (linked.has(key)) return;
    linked.add(key);
    next[a]?.push(b);
    next[b]?.push(a);
  };
  for (let p = 0; p < size; p++) {
    const a = label[p] ?? -1;
    if (a < 0) continue;
    const x = p % width;
    if (x === 0 || x === width - 1 || p < width || p >= size - width) {
      outside[a] = 1;
    }
    around(p, FOUR, (q) => {
      if (!solid[q] && hole[q] !== a) outside[a] = 1;
    });
    for (const q of [
      x + 1 < width ? p + 1 : -1,
      p + width < size ? p + width : -1,
    ]) {
      const b = q >= 0 ? (label[q] ?? -1) : -1;
      if (b >= 0 && b !== a && distance(p, q) > REGION_STEP) link(a, b);
    }
  }

  const level = new Int32Array(regions).fill(-1);
  const order: number[] = [];
  for (let r = 0; r < regions; r++) {
    if (outside[r]) {
      level[r] = 0;
      order.push(r);
    }
  }
  for (const r of order) {
    for (const n of next[r] ?? []) {
      if ((level[n] ?? 0) < 0) {
        level[n] = (level[r] ?? 0) + 1;
        order.push(n);
      }
    }
  }

  const depth = new Uint8Array(size);
  for (let p = 0; p < size; p++) {
    const r = label[p] ?? -1;
    depth[p] = r >= 0 ? Math.min(255, Math.max(0, level[r] ?? 0)) : 0;
  }

  const plate = new Uint8Array(size);
  const plated = new Uint8Array(islandSize.length);
  let painted = [width, height, -1, -1];
  const box = Array.from({ length: regions }, () => [width, height, -1, -1]);
  const area = new Int32Array(regions);
  for (let p = 0; p < size; p++) {
    if (!solid[p]) continue;
    const x = p % width;
    const y = (p - x) / width;
    painted = [
      Math.min(painted[0] ?? 0, x),
      Math.min(painted[1] ?? 0, y),
      Math.max(painted[2] ?? 0, x),
      Math.max(painted[3] ?? 0, y),
    ];
    const r = label[p] ?? -1;
    const b = box[r];
    if (!b) continue;
    area[r] = (area[r] ?? 0) + 1;
    b[0] = Math.min(b[0] ?? 0, x);
    b[1] = Math.min(b[1] ?? 0, y);
    b[2] = Math.max(b[2] ?? 0, x);
    b[3] = Math.max(b[3] ?? 0, y);
  }
  const paintedBox =
    ((painted[2] ?? 0) - (painted[0] ?? 0) + 1) *
    ((painted[3] ?? 0) - (painted[1] ?? 0) + 1);

  for (let r = 0; r < regions; r++) {
    const b = box[r] as number[];
    if ((area[r] ?? 0) < paintedBox * PLATE_EXTENT * (1 - CONTENT_MAX))
      continue;
    const [x0, y0, x1, y1] = b as [number, number, number, number];
    const w = x1 - x0 + 3;
    const h = y1 - y0 + 3;
    const cell = (i: number) => {
      const x = (i % w) + x0 - 1;
      const y = Math.floor(i / w) + y0 - 1;
      return x < 0 || x >= width || y < 0 || y >= height ? -1 : y * width + x;
    };
    const reached = new Uint8Array(w * h);
    const flood: number[] = [0];
    reached[0] = 1;
    while (flood.length > 0) {
      const i = flood.pop() as number;
      const cx = i % w;
      const cy = (i - cx) / w;
      for (const [dx, dy] of FOUR) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const j = ny * w + nx;
        if (reached[j]) continue;
        const q = cell(j);
        if (q >= 0 && label[q] === r) continue;
        reached[j] = 1;
        flood.push(j);
      }
    }
    let silhouette = 0;
    let content = 0;
    const left = new Array<number>(h).fill(w);
    const right = new Array<number>(h).fill(-1);
    for (let i = 0; i < w * h; i++) {
      if (reached[i]) continue;
      silhouette++;
      const q = cell(i);
      if (q >= 0 && solid[q] && label[q] !== r) content++;
      const cx = i % w;
      const cy = (i - cx) / w;
      left[cy] = Math.min(left[cy] ?? 0, cx);
      right[cy] = Math.max(right[cy] ?? 0, cx);
    }
    const points: [number, number][] = [];
    for (let y = 0; y < h; y++) {
      if ((right[y] ?? -1) < 0) continue;
      points.push([left[y] as number, y], [(right[y] as number) + 1, y]);
      points.push(
        [left[y] as number, y + 1],
        [(right[y] as number) + 1, y + 1],
      );
    }
    const hull = hullArea(points);
    const solidity = silhouette / hull;
    const extent = silhouette / paintedBox;
    const share = content / silhouette;
    if (
      solidity < PLATE_SOLIDITY ||
      extent < PLATE_EXTENT ||
      share < CONTENT_MIN ||
      share > CONTENT_MAX
    )
      continue;
    for (let i = 0; i < w * h; i++) {
      const q = cell(i);
      if (reached[i] || q < 0) continue;
      plate[q] = 1;
      if (solid[q]) plated[island[q] ?? 0] = 1;
    }
  }

  for (let p = 0; p < size; p++) {
    const id = island[p] ?? -1;
    if (id < 0 || !plated[id]) depth[p] = 0;
  }
  for (const members of counters) {
    let beside = -1;
    for (const p of members) {
      around(p, FOUR, (q) => {
        if (solid[q]) beside = q;
      });
      if (beside >= 0) break;
    }
    const level = depth[beside] ?? 0;
    if (level > 0) for (const p of members) depth[p] = Math.min(255, level + 1);
  }
  return { depth, plate };
}

/** Area of the convex hull of integer points (monotone chain). */
function hullArea(points: [number, number][]): number {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) =>
    ((a[0] ?? 0) - (o[0] ?? 0)) * ((b[1] ?? 0) - (o[1] ?? 0)) -
    ((a[1] ?? 0) - (o[1] ?? 0)) * ((b[0] ?? 0) - (o[0] ?? 0));
  const chain = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const point of list) {
      while (out.length >= 2) {
        const [o, a] = [out[out.length - 2], out[out.length - 1]] as [
          [number, number],
          [number, number],
        ];
        if (cross(o, a, point) > 0) break;
        out.pop();
      }
      out.push(point);
    }
    out.pop();
    return out;
  };
  const hull = [...chain(sorted), ...chain(sorted.reverse())];
  let twice = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i] as [number, number];
    const b = hull[(i + 1) % hull.length] as [number, number];
    twice += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(twice) / 2 || 1;
}
