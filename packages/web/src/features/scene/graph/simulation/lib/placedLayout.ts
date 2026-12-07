import type { Vector3Like } from "three";

/**
 * Real places (owner, 2026-09-28): a node whose Dataset gives it a place (`properties.position`,
 * `[x, y, z]`, set by the import) is pulled back toward that place by the x/y/z forces, through
 * the same cluster-target channel Tree mode uses. The pull is soft: a dragged node springs back,
 * and when a Grouping arranges, each node is also pulled part of the way to its Group's centre.
 *
 * Places come in the file's own units (metres or millimetres for a CAD export), so they are
 * centred on the origin and scaled alike on every axis until the model's longest side is
 * {@link placedSideFor} its part count: every model gets about the same density, whatever its
 * units and however fine its detail (owner, 2026-09-29; scaling by the median gap between
 * neighbours made a 5k-part assembly full of fasteners 15,000 units long). Nodes that sit on top
 * of each other (a bolt in its washer) are spread apart once, here, to
 * {@link PLACED_MIN_SEPARATION}, so no collide force has to fight the pull and the layout settles
 * still. Axes are kept: the scene is Y up, like glTF.
 */

/** About the gap between neighbouring places, in scene units: three node radii. */
const PLACED_GAP = 40;
/** How many gaps span each cube-root step of the part count along the longest side. */
const PLACED_SIDE_FACTOR = 3;

/** The longest side, in scene units, a model of `count` placed parts is scaled to. */
export const placedSideFor = (count: number): number => PLACED_GAP * Math.cbrt(Math.max(1, count)) * PLACED_SIDE_FACTOR;
/** No two targets end up closer than this: a node's diameter. */
export const PLACED_MIN_SEPARATION = 28;
/** The share of the way each node's target moves toward its Group's centre. */
export const PLACED_GROUP_PULL = 0.25;
/** Spreading stops after this many passes even if a crowd remains. */
const SPREAD_PASSES = 40;

export type Place = readonly [number, number, number];
type Point = [number, number, number];

interface PlacedNode {
  id: string | number;
  properties?: Record<string, unknown> | null;
}

type Endpoint = string | number | { id?: string | number } | null | undefined;

export interface PlacedTargetOptions {
  /** Links, so a node without a place can sit among the placed nodes it touches. */
  links?: readonly { source: Endpoint; target: Endpoint }[];
  /** Each node's Group when a Grouping arranges; its members are pulled toward their centre. */
  groupOf?: (nodeId: string) => string | null;
}

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** A node's place from its properties, or null. */
export const placeOf = (properties: Record<string, unknown> | null | undefined): Place | null => {
  const value = properties?.position;
  if (!Array.isArray(value) || value.length !== 3 || !value.every(finite)) return null;
  return value as unknown as Place;
};

/** At least half the nodes have a place: the data is laid out by its own geometry. */
export const hasPlaces = (nodes: readonly PlacedNode[]): boolean =>
  nodes.length > 0 &&
  nodes.filter((node) => placeOf(node.properties) !== null).length * 2 >= nodes.length;

const endpointId = (endpoint: Endpoint): string | null => {
  if (endpoint === null || endpoint === undefined) return null;
  if (typeof endpoint === "object") return endpoint.id === undefined ? null : String(endpoint.id);
  return String(endpoint);
};

/** A node without a place takes the mean place of its placed neighbours (two rounds). */
const fillFromNeighbours = (
  ids: readonly string[],
  places: Map<string, Point>,
  links: PlacedTargetOptions["links"],
): void => {
  if (!links || links.length === 0) return;
  const neighbours = new Map<string, string[]>();
  for (const link of links) {
    const source = endpointId(link.source);
    const target = endpointId(link.target);
    if (source === null || target === null) continue;
    for (const [from, to] of [[source, target], [target, source]] as const) {
      const list = neighbours.get(from);
      if (list) list.push(to);
      else neighbours.set(from, [to]);
    }
  }
  for (let round = 0; round < 2; round += 1) {
    const found = new Map<string, Point>();
    for (const id of ids) {
      if (places.has(id)) continue;
      const placed = (neighbours.get(id) ?? []).flatMap((other) => {
        const point = places.get(other);
        return point ? [point] : [];
      });
      if (placed.length === 0) continue;
      const mean: Point = [0, 0, 0];
      for (const point of placed) for (let axis = 0; axis < 3; axis += 1) mean[axis]! += point[axis]! / placed.length;
      found.set(id, mean);
    }
    for (const [id, point] of found) places.set(id, point);
  }
};

const gap = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * A cube's key: a hash of its integer coordinates, never a string (building 27 strings per point
 * per pass cost most of a 6k-part model's layout). Two cubes sharing a key only add candidates,
 * and every candidate's real distance is checked, so the result is the same.
 */
const cellKey = (x: number, y: number, z: number): number => ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) | 0;

/** Buckets points into cubes of `size`, for neighbour lookups without an all-pairs scan. */
const bucketsOf = (points: readonly Point[], size: number) => {
  const buckets = new Map<number, number[]>();
  points.forEach((point, index) => {
    const key = cellKey(Math.floor(point[0] / size), Math.floor(point[1] / size), Math.floor(point[2] / size));
    const bucket = buckets.get(key);
    if (bucket) bucket.push(index);
    else buckets.set(key, [index]);
  });
  const around = (point: Point, reach: number): number[] => {
    const cx = Math.floor(point[0] / size);
    const cy = Math.floor(point[1] / size);
    const cz = Math.floor(point[2] / size);
    const found: number[] = [];
    for (let dx = -reach; dx <= reach; dx += 1)
      for (let dy = -reach; dy <= reach; dy += 1)
        for (let dz = -reach; dz <= reach; dz += 1) {
          const bucket = buckets.get(cellKey(cx + dx, cy + dy, cz + dz));
          if (bucket) for (const index of bucket) found.push(index);
        }
    return found;
  };
  return { around };
};

/** A fixed direction for two nodes at the same place: points on a sphere, by index. */
const splitDirection = (seed: number): Point => {
  const y = 1 - 2 * ((seed * 0.618033988749895) % 1);
  const radius = Math.sqrt(Math.max(0, 1 - y * y));
  const angle = seed * 2.399963229728653;
  return [radius * Math.cos(angle), y, radius * Math.sin(angle)];
};

/** Push apart any two points closer than `minimum`, in node order, until none are. */
const spread = (points: Point[], minimum: number): void => {
  for (let pass = 0; pass < SPREAD_PASSES; pass += 1) {
    const { around } = bucketsOf(points, minimum);
    let moved = false;
    points.forEach((point, index) => {
      for (const other of around(point, 1)) {
        if (other <= index) continue;
        const next = points[other]!;
        const distance = gap(point, next);
        if (distance >= minimum) continue;
        const direction =
          distance > 1e-9
            ? ([0, 1, 2].map((axis) => (next[axis]! - point[axis]!) / distance) as Point)
            : splitDirection(index * 7919 + other);
        const push = (minimum - distance) / 2;
        for (let axis = 0; axis < 3; axis += 1) {
          point[axis]! -= direction[axis]! * push;
          next[axis]! += direction[axis]! * push;
        }
        moved = true;
      }
    });
    if (!moved) return;
  }
};

/** Each placed node's target in scene units, by node id; nodes without a place get none. */
export const placedTargets = (
  nodes: readonly PlacedNode[],
  options: PlacedTargetOptions = {},
): Map<string, Vector3Like> => {
  const ids = nodes.map((node) => String(node.id));
  const places = new Map<string, Point>();
  nodes.forEach((node, index) => {
    const place = placeOf(node.properties);
    if (place) places.set(ids[index]!, [place[0], place[1], place[2]]);
  });
  fillFromNeighbours(ids, places, options.links);
  const placedIds = ids.filter((id) => places.has(id));
  const targets = new Map<string, Vector3Like>();
  if (placedIds.length === 0) return targets;

  const raw = placedIds.map((id) => places.get(id)!);
  const low: Point = [Infinity, Infinity, Infinity];
  const high: Point = [-Infinity, -Infinity, -Infinity];
  for (const point of raw) {
    for (let axis = 0; axis < 3; axis += 1) {
      low[axis] = Math.min(low[axis]!, point[axis]!);
      high[axis] = Math.max(high[axis]!, point[axis]!);
    }
  }
  const centre = [0, 1, 2].map((axis) => (low[axis]! + high[axis]!) / 2);
  const longest = Math.max(...[0, 1, 2].map((axis) => high[axis]! - low[axis]!));
  const scale = longest > 0 ? placedSideFor(raw.length) / longest : 0;
  const points = raw.map((p) => [0, 1, 2].map((axis) => (p[axis]! - centre[axis]!) * scale) as Point);

  if (options.groupOf) {
    const sums = new Map<string, { sum: Point; count: number }>();
    const groups = placedIds.map((id) => options.groupOf!(id));
    groups.forEach((group, index) => {
      if (group === null) return;
      const entry = sums.get(group) ?? { sum: [0, 0, 0], count: 0 };
      for (let axis = 0; axis < 3; axis += 1) entry.sum[axis]! += points[index]![axis]!;
      entry.count += 1;
      sums.set(group, entry);
    });
    groups.forEach((group, index) => {
      const entry = group === null ? undefined : sums.get(group);
      if (!entry) return;
      for (let axis = 0; axis < 3; axis += 1) {
        const centreOfGroup = entry.sum[axis]! / entry.count;
        points[index]![axis]! += PLACED_GROUP_PULL * (centreOfGroup - points[index]![axis]!);
      }
    });
  }

  spread(points, PLACED_MIN_SEPARATION);
  placedIds.forEach((id, index) => {
    const [x, y, z] = points[index]!;
    targets.set(id, { x, y, z });
  });
  return targets;
};
