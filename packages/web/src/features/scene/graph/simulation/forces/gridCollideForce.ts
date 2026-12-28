/**
 * d3's collide (`forceCollide` in d3-force-3d), on a hashed grid instead of an octree.
 *
 * Same rule and same arithmetic: a body is where it is heading (`x + vx`, read live, so a push
 * earlier in the iteration counts), two bodies overlap when they sit closer than the sum of their
 * radii, and each overlap pushes both apart, the smaller body moving more. What changes is how
 * candidates are found. d3-force-3d rebuilds an octree each iteration and visits it through a
 * callback that allocates an array per visited cell: at 35k nodes a Tree-mode tick took 160 ms
 * and a Force-mode one 530 ms (a 64 MB Graphify graph).
 *
 * Here each body falls in a cell as wide as the largest collision distance, so it can only touch
 * bodies in the 27 cells around its own (9 in 2D), read as 9 runs of 3 (3 in 2D). Cells are hashed into a table about twice the
 * bodies' count, so a layout as wide as a big tree costs no more than a compact one; a bucket a
 * far cell shares is skipped body by body, by its cell. Each iteration copies the bodies into
 * typed arrays in bucket order, works there, and writes the velocities back, so neighbours sit
 * next to each other in memory and no node object is read in the inner loop.
 *
 * Pairs are visited in another order than d3's, so a crowd settles along a slightly different
 * path; a body that touches one other gets exactly d3's push.
 */

interface Body {
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
}

type RadiusAccessor<Node> = number | ((node: Node, index: number, nodes: Node[]) => number);

/** d3's jiggle: a tiny random nudge so coincident bodies part. */
const jiggle = (random: () => number): number => (random() - 0.5) * 1e-6;

/**
 * A cell's bucket: its row (y, z) hashed with the classic spatial-hash primes, plus x, folded into
 * the table. Adding x keeps a row's neighbouring cells in neighbouring buckets, so the three cells
 * a body reads along x are one run of slots.
 */
const bucketOf = (cx: number, cy: number, cz: number, mask: number): number =>
  ((Math.imul(cy, 19349663) ^ Math.imul(cz, 83492791)) + cx) & mask;

export type GridCollideForce<Node extends Body> = ((alpha: number) => void) & {
  /** As d3 calls it: the nodes, then its random source and the dimension count, in any order. */
  initialize: (nodes: Node[], ...args: unknown[]) => void;
  radius: {
    (): RadiusAccessor<Node>;
    (value: RadiusAccessor<Node>): GridCollideForce<Node>;
  };
  strength: {
    (): number;
    (value: number): GridCollideForce<Node>;
  };
  iterations: {
    (): number;
    (value: number): GridCollideForce<Node>;
  };
};

export const createGridCollideForce = <Node extends Body>(
  initialRadius: RadiusAccessor<Node> = 1,
): GridCollideForce<Node> => {
  let nodes: Node[] = [];
  let dims = 2;
  let random: () => number = Math.random;
  let radiusOf: RadiusAccessor<Node> = initialRadius;
  let strength = 1;
  let iterations = 1;
  let radii = new Float64Array(0);
  let maxRadius = 0;

  // Scratch, sized on initialize and reused every tick. `bucketOfBody` is by body index; the
  // `slot*` arrays hold the bodies in bucket order.
  let bucketOfBody = new Int32Array(0);
  let bucketStart = new Int32Array(0);
  let bucketFill = new Int32Array(0);
  let mask = 0;
  let slotBody = new Int32Array(0);
  let slotRadius = new Float64Array(0);
  let slotCellX = new Int32Array(0);
  let slotCellY = new Int32Array(0);
  let slotCellZ = new Int32Array(0);
  let slotX = new Float64Array(0);
  let slotY = new Float64Array(0);
  let slotZ = new Float64Array(0);
  let slotVx = new Float64Array(0);
  let slotVy = new Float64Array(0);
  let slotVz = new Float64Array(0);

  const readRadii = () => {
    const n = nodes.length;
    radii = new Float64Array(n);
    maxRadius = 0;
    for (let i = 0; i < n; i += 1) {
      const raw = typeof radiusOf === "function" ? radiusOf(nodes[i], i, nodes) : radiusOf;
      const r = Number.isFinite(raw) && raw > 0 ? raw : 0;
      radii[i] = r;
      if (r > maxRadius) maxRadius = r;
    }
  };

  const sizeScratch = () => {
    const n = nodes.length;
    bucketOfBody = new Int32Array(n);
    let size = 16;
    while (size < n * 2) size *= 2;
    mask = size - 1;
    bucketStart = new Int32Array(size + 1);
    bucketFill = new Int32Array(size);
    slotBody = new Int32Array(n);
    slotRadius = new Float64Array(n);
    slotCellX = new Int32Array(n);
    slotCellY = new Int32Array(n);
    slotCellZ = new Int32Array(n);
    slotX = new Float64Array(n);
    slotY = new Float64Array(n);
    slotZ = new Float64Array(n);
    slotVx = new Float64Array(n);
    slotVy = new Float64Array(n);
    slotVz = new Float64Array(n);
  };

  const iterate = () => {
    const n = nodes.length;
    const cell = 2 * maxRadius;

    // Count the bodies per bucket, by the cell each is heading into.
    bucketStart.fill(0);
    for (let i = 0; i < n; i += 1) {
      const node = nodes[i];
      const x = node.x! + node.vx!;
      const y = dims > 1 ? node.y! + node.vy! : 0;
      const z = dims > 2 ? node.z! + node.vz! : 0;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        bucketOfBody[i] = -1;
        continue;
      }
      const bucket = bucketOf(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell), mask);
      bucketOfBody[i] = bucket;
      bucketStart[bucket + 1] += 1;
    }
    for (let b = 0; b <= mask; b += 1) bucketStart[b + 1] += bucketStart[b];
    bucketFill.set(bucketStart.subarray(0, mask + 1));

    // Copy them into their slots, in bucket order.
    for (let i = 0; i < n; i += 1) {
      const bucket = bucketOfBody[i];
      if (bucket === -1) continue;
      const slot = bucketFill[bucket];
      bucketFill[bucket] = slot + 1;
      const node = nodes[i];
      const x = node.x!;
      const y = dims > 1 ? node.y! : 0;
      const z = dims > 2 ? node.z! : 0;
      const vx = node.vx!;
      const vy = dims > 1 ? node.vy! : 0;
      const vz = dims > 2 ? node.vz! : 0;
      slotBody[slot] = i;
      slotRadius[slot] = radii[i]!;
      slotX[slot] = x;
      slotY[slot] = y;
      slotZ[slot] = z;
      slotVx[slot] = vx;
      slotVy[slot] = vy;
      slotVz[slot] = vz;
      slotCellX[slot] = Math.floor((x + vx) / cell);
      slotCellY[slot] = Math.floor((y + vy) / cell);
      slotCellZ[slot] = Math.floor((z + vz) / cell);
    }
    const placed = bucketStart[mask + 1];

    const zSpan = dims > 2 ? 1 : 0;
    const ySpan = dims > 1 ? 1 : 0;
    for (let s = 0; s < placed; s += 1) {
      const i = slotBody[s];
      const ri = slotRadius[s];
      const ri2 = ri * ri;
      // Where this body is heading as its visit begins, as d3 reads it.
      const xi = slotX[s] + slotVx[s];
      const yi = slotY[s] + slotVy[s];
      const zi = slotZ[s] + slotVz[s];
      const ci = slotCellX[s];
      const cj = slotCellY[s];
      const ck = slotCellZ[s];
      for (let gz = ck - zSpan; gz <= ck + zSpan; gz += 1) {
        for (let gy = cj - ySpan; gy <= cj + ySpan; gy += 1) {
          // The row's three cells: one run of buckets, or, where the run wraps past the table's
          // end, its two pieces.
          const first = bucketOf(ci - 1, gy, gz, mask);
          const last = first + 2;
          for (let piece = 0; piece < (last > mask ? 2 : 1); piece += 1) {
            const from = piece === 0 ? bucketStart[first] : 0;
            const to = piece === 0 ? bucketStart[Math.min(last, mask) + 1] : bucketStart[last - mask];
            for (let m = from; m < to; m += 1) {
              // Only bodies of these cells, not of another that hashed to the same bucket; and each
              // pair once, from its lower index, as d3 does.
              if (slotCellY[m] !== gy || slotCellZ[m] !== gz) continue;
              const dx = slotCellX[m] - ci;
              if (dx < -1 || dx > 1 || slotBody[m] <= i) continue;
              let rj = slotRadius[m];
              let r = ri + rj;
              let x = xi - slotX[m] - slotVx[m];
              let y = yi - slotY[m] - slotVy[m];
              let z = zi - slotZ[m] - slotVz[m];
              let l = x * x + y * y + z * z;
              if (l >= r * r) continue;
              if (x === 0) {
                x = jiggle(random);
                l += x * x;
              }
              if (dims > 1 && y === 0) {
                y = jiggle(random);
                l += y * y;
              }
              if (dims > 2 && z === 0) {
                z = jiggle(random);
                l += z * z;
              }
              l = Math.sqrt(l);
              l = ((r - l) / l) * strength;
              rj *= rj;
              r = rj / (ri2 + rj);
              slotVx[s] += (x *= l) * r;
              if (dims > 1) slotVy[s] += (y *= l) * r;
              if (dims > 2) slotVz[s] += (z *= l) * r;
              r = 1 - r;
              slotVx[m] -= x * r;
              if (dims > 1) slotVy[m] -= y * r;
              if (dims > 2) slotVz[m] -= z * r;
            }
          }
        }
      }
    }

    for (let s = 0; s < placed; s += 1) {
      const node = nodes[slotBody[s]];
      node.vx = slotVx[s]!;
      if (dims > 1) node.vy = slotVy[s]!;
      if (dims > 2) node.vz = slotVz[s]!;
    }
  };

  const force = ((_alpha: number) => {
    if (nodes.length < 2 || maxRadius <= 0) return;
    for (let k = 0; k < iterations; k += 1) iterate();
  }) as GridCollideForce<Node>;

  force.initialize = (next: Node[], ...args: unknown[]) => {
    nodes = next;
    random = (args.find((arg) => typeof arg === "function") as (() => number) | undefined) ?? Math.random;
    dims = (args.find((arg) => arg === 1 || arg === 2 || arg === 3) as number | undefined) ?? 2;
    readRadii();
    sizeScratch();
  };

  force.radius = ((value?: RadiusAccessor<Node>) => {
    if (value === undefined) return radiusOf;
    radiusOf = value;
    readRadii();
    return force;
  }) as GridCollideForce<Node>["radius"];

  force.strength = ((value?: number) => {
    if (value === undefined) return strength;
    strength = +value;
    return force;
  }) as GridCollideForce<Node>["strength"];

  force.iterations = ((value?: number) => {
    if (value === undefined) return iterations;
    iterations = +value;
    return force;
  }) as GridCollideForce<Node>["iterations"];

  return force;
};
