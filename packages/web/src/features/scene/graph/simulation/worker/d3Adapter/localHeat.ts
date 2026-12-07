/**
 * Local heat (#67, #109): a node near a drag moves as if the simulation's
 * alpha were its own, higher "heat", while every other node moves exactly as
 * the Scene's own alpha says. d3's alpha is one global number that scales
 * every force, so a drag used to heat the whole graph just to let the dragged
 * node's neighbours follow it, and everything far away drifted too: a layout
 * that had stopped short of its balance went on settling, every node at once
 * (#109: seconds after a drop "the whole cluster shifts").
 *
 * How: the worker ticks d3 at the hottest node's alpha, then scales each other
 * node's step back down to its own. d3's tick adds `alpha * force` to each
 * velocity, then keeps `retention` of it and moves the node by the result.
 * With the velocity from before the tick (`v0`) and after it (`v2`), the
 * force's contribution is recoverable, and scaling it by `own / alpha` gives
 * the step the node would have taken at its own alpha. The scale is never
 * above 1, so no force (collide is not scaled by alpha at all) is ever
 * amplified. Nothing about d3's force order or the force registry changes.
 *
 * A held node (#109, `HELD_CONSTRAINT_FLAG`) gets a scale of 0: no force moves
 * it and it keeps only its own momentum, so a node a drag let go of rests
 * where it was put, or glides a short way first when it was flicked.
 */

/**
 * Heat (effective alpha) by link distance from the dragged node(s), indexed by
 * hop: the dragged nodes themselves (hop 0), their neighbours, and two more
 * rings fading out. Beyond that, nodes keep the Scene's own alpha.
 *
 * The rings match the old global drag heat (0.3 to 0.35), so neighbours follow
 * a drag as briskly as before. A released node is held where it lands in every
 * layout but Real places, so its own heat only matters there: it brings the
 * node back to its place.
 */
export const LOCAL_HEAT_BY_HOP: readonly number[] = [0.35, 0.35, 0.2, 0.1];

/**
 * Per-tick decay of the local heat once the drag is released: about 1.5 s at
 * 60 ticks/s to fall from 0.35 to `LOCAL_HEAT_FLOOR`. Close to d3's own alpha
 * decay (about 0.977 per tick), a little faster so a release settles promptly.
 */
export const LOCAL_HEAT_RELEASE_DECAY = 0.955;

/** Local heat below this is dropped entirely (d3's own `alphaMin` is 0.005). */
export const LOCAL_HEAT_FLOOR = 0.005;

/**
 * Heat per node index for a drag of `sources`, by breadth-first link distance
 * over `links` (flat index pairs, as in the simulation layout). Nodes further
 * than the heat table reaches get 0 (no local heat).
 */
export const computeLocalHeat = (
  nodeCount: number,
  links: ArrayLike<number>,
  sources: readonly number[],
  byHop: readonly number[] = LOCAL_HEAT_BY_HOP
): Float32Array => {
  const heat = new Float32Array(nodeCount);
  if (sources.length === 0 || byHop.length === 0) return heat;

  const neighbours: number[][] = Array.from({ length: nodeCount }, () => []);
  for (let i = 0; i + 1 < links.length; i += 2) {
    const a = links[i];
    const b = links[i + 1];
    if (a >= nodeCount || b >= nodeCount) continue;
    neighbours[a].push(b);
    neighbours[b].push(a);
  }

  const hops = new Int32Array(nodeCount).fill(-1);
  let frontier: number[] = [];
  for (const source of sources) {
    if (source < 0 || source >= nodeCount || hops[source] === 0) continue;
    hops[source] = 0;
    frontier.push(source);
  }
  for (let hop = 0; hop < byHop.length && frontier.length > 0; hop += 1) {
    const next: number[] = [];
    for (const index of frontier) {
      heat[index] = byHop[hop];
      if (hop + 1 >= byHop.length) continue;
      for (const neighbour of neighbours[index]) {
        if (hops[neighbour] !== -1) continue;
        hops[neighbour] = hop + 1;
        next.push(neighbour);
      }
    }
    frontier = next;
  }
  return heat;
};

export interface HeatedNode {
  x?: number;
  y?: number;
  z?: number;
  vx?: number;
  vy?: number;
  vz?: number;
  fx?: number | null;
  fy?: number | null;
  fz?: number | null;
}

/** Where a node's heat and velocity snapshot live: its layout index. Defaults
 *  to the node's position in the array. */
export type HeatIndexOf = (node: HeatedNode, position: number) => number;

const positionInArray: HeatIndexOf = (_node, position) => position;

/** Copies each node's velocity into `out` (3 per layout index) before a tick. */
export const snapshotVelocities = (
  nodes: readonly HeatedNode[],
  out: Float64Array,
  indexOf: HeatIndexOf = positionInArray
): void => {
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (!node) continue;
    const index = indexOf(node, i);
    out[index * 3] = node.vx ?? 0;
    out[index * 3 + 1] = node.vy ?? 0;
    out[index * 3 + 2] = node.vz ?? 0;
  }
};

/** The hottest node's heat (0 for none). */
export const peakHeat = (heat: Float32Array): number => {
  let peak = 0;
  for (let i = 0; i < heat.length; i += 1) {
    if (heat[i] > peak) peak = heat[i];
  }
  return peak;
};

/**
 * After one d3 tick at `alpha` (the hottest node's), gives every node the step
 * it would have taken at its own alpha: its heat, or the Scene's own
 * `ambient` alpha when that is higher (local heat never cools anything), or
 * nothing but its momentum when it is `held`. `v0` is the velocity snapshot
 * from before the tick; `retention` is d3's per-tick velocity retention (1
 * minus its `velocityDecay`). Pass only the nodes d3 actually ticked (a node
 * it skipped has no force step to rescale). Fixed nodes and nodes as hot as
 * the tick are left alone.
 */
export const applyLocalHeat = ({
  nodes,
  heat,
  held = null,
  v0,
  alpha,
  ambient,
  retention,
  indexOf = positionInArray,
}: {
  nodes: readonly HeatedNode[];
  /** Heat by layout index, or null when no drag heats the Scene. */
  heat: Float32Array | null;
  /** 1 for a held node, by layout index. */
  held?: Uint8Array | null;
  v0: Float64Array;
  /** The alpha d3 ticked at. */
  alpha: number;
  /** The Scene's own alpha this tick. */
  ambient: number;
  retention: number;
  indexOf?: HeatIndexOf;
}): void => {
  for (let position = 0; position < nodes.length; position += 1) {
    const node = nodes[position];
    if (!node) continue;
    const i = indexOf(node, position);
    const isHeld = held?.[i] === 1;
    const own = isHeld ? 0 : Math.max(ambient, heat?.[i] ?? 0);
    // A held node sheds even the forces d3 applies at alpha 0 (collide).
    if (!isHeld && own >= alpha) continue;
    if (node.fx != null || node.fy != null || node.fz != null) continue;
    const gain = alpha > 0 ? own / alpha : 0;
    const settle = (1 - gain) * retention;
    const vx = node.vx ?? 0;
    const vy = node.vy ?? 0;
    const vz = node.vz ?? 0;
    const nvx = gain * vx + settle * v0[i * 3];
    const nvy = gain * vy + settle * v0[i * 3 + 1];
    const nvz = gain * vz + settle * v0[i * 3 + 2];
    node.x = (node.x ?? 0) + (nvx - vx);
    node.y = (node.y ?? 0) + (nvy - vy);
    node.z = (node.z ?? 0) + (nvz - vz);
    node.vx = nvx;
    node.vy = nvy;
    node.vz = nvz;
  }
};

/**
 * Cools released local heat by one tick. Returns false once nothing is left
 * above `LOCAL_HEAT_FLOOR`, so the caller can drop the heat entirely.
 */
export const decayLocalHeat = (
  heat: Float32Array,
  factor: number = LOCAL_HEAT_RELEASE_DECAY
): boolean => {
  let anyLeft = false;
  for (let i = 0; i < heat.length; i += 1) {
    if (heat[i] === 0) continue;
    const next = heat[i] * factor;
    heat[i] = next < LOCAL_HEAT_FLOOR ? 0 : next;
    if (heat[i] > 0) anyLeft = true;
  }
  return anyLeft;
};
