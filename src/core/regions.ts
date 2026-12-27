const SOLID_ALPHA = 128;
/** Colour distance past which two neighbouring pixels belong to different regions. */
const REGION_STEP = 60;
/** Share of an island that must lie at depth 1 or more for it to count as a plate. */
const PLATE_SHARE = 0.03;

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
  /** 1 where the pixel is part of a plate: an island that carries content. */
  plate: Uint8Array;
};

/**
 * Nesting of the colour regions of a rendered picture. `pixels` is RGBA as resvg renders it, premultiplied.
 * Depth 0 touches transparency or the canvas edge; crossing into a clearly different colour goes one deeper.
 * An island (connected opaque pixels) whose deeper part is under 3% of it carries no content: all depth 0.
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

  const queue = new Int32Array(size);
  let tail = 0;
  for (let p = 0; p < size; p++) if (core[p]) queue[tail++] = p;
  for (let head = 0; head < tail; head++) {
    const p = queue[head] as number;
    around(p, FOUR, (q) => {
      if (solid[q] && (label[q] ?? 0) < 0) {
        label[q] = label[p] ?? -1;
        queue[tail++] = q;
      }
    });
  }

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
      if (!solid[q]) outside[a] = 1;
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
  const deep = new Array<number>(islandSize.length).fill(0);
  for (let p = 0; p < size; p++) {
    const r = label[p] ?? -1;
    const d = r >= 0 ? Math.min(255, Math.max(0, level[r] ?? 0)) : 0;
    depth[p] = d;
    if (d > 0) deep[island[p] ?? 0] = (deep[island[p] ?? 0] ?? 0) + 1;
  }

  const plates = islandSize.map(
    (count, id) =>
      (deep[id] ?? 0) >= count * PLATE_SHARE && (deep[id] ?? 0) > 0,
  );
  const plate = new Uint8Array(size);
  for (let p = 0; p < size; p++) {
    const id = island[p] ?? -1;
    if (id >= 0 && plates[id]) plate[p] = 1;
    else depth[p] = 0;
  }
  return { depth, plate };
}
