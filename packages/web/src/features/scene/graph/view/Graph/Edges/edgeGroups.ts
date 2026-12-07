import { Color } from "three";
import { create } from "zustand";

import { resolveEndpointId } from "@/entities/brain/lib/forceGraph";
import type { LinkObject } from "@/shared/types/graphData";

/**
 * What the link shader knows of Groups: the Outline Grouping's regions (the territories layer's),
 * numbered from 1 so 0 can mean "in no Group", and one colour each.
 */

/** Groups the colour table holds; a region past it is drawn as in no Group. */
export const GROUP_TABLE_WIDTH = 1024;
/** The table's rows: each Group's colour, whether it is pointed at, and its centre (xyz, w 1). */
export const GROUP_TABLE_ROWS = 3;

export interface EdgeGroups {
  /** Node id to its region's index in the territories. */
  regionByNode: ReadonlyMap<string, number>;
  /** Region index to its territory colour, sRGB hex. */
  colors: readonly string[];
}

interface EdgeGroupState {
  groups: EdgeGroups | null;
  /** The regions the viewer points at (a legend row, a territory): their links lift, the rest drop back. */
  focus: ReadonlySet<number> | null;
}

/** Written only by the territories layer; read by the link layer. Presentation only. */
export const useEdgeGroupStore = create<EdgeGroupState>(() => ({ groups: null, focus: null }));

export const publishEdgeGroups = (regionByNode: ReadonlyMap<string, number>, colors: readonly string[]): void => {
  const current = useEdgeGroupStore.getState().groups;
  if (current && current.regionByNode === regionByNode && current.colors === colors) return;
  useEdgeGroupStore.setState({ groups: { regionByNode, colors } });
};

const sameRegions = (a: ReadonlySet<number> | null, b: ReadonlySet<number> | null): boolean => {
  if (a === b) return true;
  if (a === null || b === null || a.size !== b.size) return false;
  for (const region of a) if (!b.has(region)) return false;
  return true;
};

/** The regions pointed at, or null for none; an empty set is none. Written only by the territories layer. */
export const publishEdgeFocus = (regions: ReadonlySet<number> | null): void => {
  const next = regions !== null && regions.size > 0 ? regions : null;
  if (sameRegions(useEdgeGroupStore.getState().focus, next)) return;
  useEdgeGroupStore.setState({ focus: next });
};

export const clearEdgeGroups = (): void => {
  const { groups, focus } = useEdgeGroupStore.getState();
  if (groups !== null || focus !== null) useEdgeGroupStore.setState({ groups: null, focus: null });
};

const groupOf = (regionByNode: ReadonlyMap<string, number>, nodeId: string | undefined): number => {
  if (nodeId === undefined) return 0;
  const region = regionByNode.get(nodeId);
  return region === undefined || region + 1 > GROUP_TABLE_WIDTH ? 0 : region + 1;
};

/** The Groups at a link's two ends: 1-based, 0 for a node in none. */
export const edgeGroupsOf = (
  regionByNode: ReadonlyMap<string, number>,
  sourceId: string | undefined,
  targetId: string | undefined,
): { source: number; target: number } => ({
  source: groupOf(regionByNode, sourceId),
  target: groupOf(regionByNode, targetId),
});

const PAIR_STRIDE = 1 << 16;

/** One key for a pair of Groups, whichever end is which. */
export const groupPairKey = (a: number, b: number): number =>
  a <= b ? a * PAIR_STRIDE + b : b * PAIR_STRIDE + a;

type Endpoints = Pick<LinkObject, "source" | "target">;

/**
 * How many links join each pair of Groups (a Group with itself counts too): how crowded a link's
 * lane is, which the shader thins it by. A pair with a node in no Group counts under 0.
 */
export const countGroupPairs = (
  regionByNode: ReadonlyMap<string, number>,
  links: Iterable<Endpoints>,
): Map<number, number> => {
  const counts = new Map<number, number>();
  for (const link of links) {
    const { source, target } = edgeGroupsOf(
      regionByNode,
      resolveEndpointId(link.source),
      resolveEndpointId(link.target),
    );
    const key = groupPairKey(source, target);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
};

/**
 * The table the shader reads, `GROUP_TABLE_ROWS` rows by `GROUP_TABLE_WIDTH`: a linear colour per
 * Group (alpha 1, alpha 0 for none), then a 1 (red) for each Group pointed at, then each Group's
 * centre (`GroupCentroids.data`: w 1 when it has one).
 */
export const groupTableData = (
  colors: readonly string[],
  focus: ReadonlySet<number> | null = null,
  centroids: Float32Array | null = null,
): Float32Array => {
  const data = new Float32Array(GROUP_TABLE_WIDTH * GROUP_TABLE_ROWS * 4);
  if (centroids) data.set(centroids.subarray(0, GROUP_TABLE_WIDTH * 4), GROUP_TABLE_WIDTH * 2 * 4);
  if (focus) {
    for (const region of focus) {
      if (region >= 0 && region < GROUP_TABLE_WIDTH) data[(GROUP_TABLE_WIDTH + region) * 4] = 1;
    }
  }
  const color = new Color();
  const count = Math.min(colors.length, GROUP_TABLE_WIDTH);
  for (let index = 0; index < count; index += 1) {
    const hex = colors[index];
    if (!hex) continue;
    color.set(hex);
    data[index * 4] = color.r;
    data[index * 4 + 1] = color.g;
    data[index * 4 + 2] = color.b;
    data[index * 4 + 3] = 1;
  }
  return data;
};

/**
 * How many links each node is at the end of (a link to itself once): with no Groups, a link is as
 * crowded as its busier end, which is what makes a hub's fan.
 */
export const countLinksPerNode = (links: Iterable<Endpoints>): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const link of links) {
    const source = resolveEndpointId(link.source);
    const target = resolveEndpointId(link.target);
    if (source !== undefined) counts.set(source, (counts.get(source) ?? 0) + 1);
    if (target !== undefined && target !== source) counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  return counts;
};

/** What `GroupCentroids` reads of the node pool. */
export interface CentroidPool {
  /** Goes up at every growth. */
  generation: number;
  /** `x, y, z, opacity` per slot. */
  positionData: Float32Array;
  getHighWaterMark: () => number;
  getSlot: (nodeId: string) => number | undefined;
}

/**
 * Each Group's centre, the mean of its drawn members' positions: the point links between Groups
 * bundle through. `data` is a table row (`x, y, z, w` per Group, w 1 when the Group has a member
 * drawn), written where the shader reads it. Its slot-to-Group map is rebuilt only when the Groups,
 * the pool's size or its slot count change; the sum is one pass over the slots.
 */
export class GroupCentroids {
  readonly data = new Float32Array(GROUP_TABLE_WIDTH * 4);
  private slotRegion = new Int32Array(0);
  private mappedGroups: EdgeGroups | null = null;
  private mappedGeneration = -1;
  private mappedSlots = -1;
  private readonly sums = new Float64Array(GROUP_TABLE_WIDTH * 4);
  private hadData = false;

  /** Recomputes the centres; says whether any changed. */
  update(pool: CentroidPool, groups: EdgeGroups | null): boolean {
    if (!groups) {
      const had = this.hadData;
      this.data.fill(0);
      this.hadData = false;
      this.mappedGroups = null;
      return had;
    }
    const slots = pool.getHighWaterMark();
    if (groups !== this.mappedGroups || pool.generation !== this.mappedGeneration || slots !== this.mappedSlots) {
      this.slotRegion = new Int32Array(slots).fill(-1);
      for (const [nodeId, region] of groups.regionByNode) {
        if (region < 0 || region >= GROUP_TABLE_WIDTH) continue;
        const slot = pool.getSlot(nodeId);
        if (slot !== undefined && slot < slots) this.slotRegion[slot] = region;
      }
      this.mappedGroups = groups;
      this.mappedGeneration = pool.generation;
      this.mappedSlots = slots;
    }

    const { sums, slotRegion } = this;
    const positions = pool.positionData;
    sums.fill(0);
    for (let slot = 0; slot < slots; slot += 1) {
      const region = slotRegion[slot]!;
      if (region < 0) continue;
      sums[region * 4] += positions[slot * 4]!;
      sums[region * 4 + 1] += positions[slot * 4 + 1]!;
      sums[region * 4 + 2] += positions[slot * 4 + 2]!;
      sums[region * 4 + 3] += 1;
    }

    const { data } = this;
    let changed = !this.hadData;
    for (let region = 0; region < GROUP_TABLE_WIDTH; region += 1) {
      const count = sums[region * 4 + 3]!;
      for (let axis = 0; axis < 3; axis += 1) {
        const next = count > 0 ? sums[region * 4 + axis]! / count : 0;
        if (data[region * 4 + axis] !== Math.fround(next)) {
          data[region * 4 + axis] = next;
          changed = true;
        }
      }
      const has = count > 0 ? 1 : 0;
      if (data[region * 4 + 3] !== has) {
        data[region * 4 + 3] = has;
        changed = true;
      }
    }
    this.hadData = true;
    return changed;
  }
}
