import type { BlockStats } from "@/entities/query/model/blockStats";

export interface ConstellationDot {
  kind: string;
  cx: number;
  cy: number;
  r: number;
}

export interface ConstellationEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Constellation {
  dots: ConstellationDot[];
  edges: ConstellationEdge[];
}

export interface ConstellationOptions {
  width: number;
  height: number;
  /** More than eight dots in 152px reads as noise, not as a graph. */
  maxDots?: number;
  minRadius?: number;
  maxRadius?: number;
}

/**
 * FNV-1a over the kind name. Deterministic across runs, machines, and reloads:
 * `Math.random()` would break the "same block always draws identically" contract
 * that makes this whole module unit-testable with no canvas.
 */
const hashKind = (kind: string): number => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < kind.length; i += 1) {
    hash ^= kind.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
};

/**
 * Pure `BlockStats -> geometry`. No DOM, no canvas, no clock.
 *
 * Position comes from a hash of the KIND NAME rather than its index, so a kind
 * keeps its spot as counts change and as you scrub between blocks. Area is
 * proportional to count, so the radius scales with the square root.
 *
 * Colour is deliberately not computed here: the component resolves it through
 * `getNodeTypeColor` so thumbnails match the 3D scene's assigned type colours.
 */
export const layoutConstellation = (
  stats: BlockStats,
  options: ConstellationOptions,
): Constellation => {
  const { width, height, maxDots = 8, minRadius = 2, maxRadius = 11 } = options;

  const padding = maxRadius;
  const spanX = Math.max(0, width - padding * 2);
  const spanY = Math.max(0, height - padding * 2);

  // `deriveBlockStats` already sorted by descending count, ties broken by name.
  const picked = stats.kinds.slice(0, maxDots);
  // Computed as a max over `picked`, not `picked[0]`, so radius stays bounded by
  // maxRadius even if a caller ever hands in kinds that are not already sorted.
  const largest = picked.reduce((max, { count }) => Math.max(max, count), 0);

  const dots: ConstellationDot[] = picked.map(({ kind, count }) => {
    const hash = hashKind(kind);
    return {
      kind,
      cx: padding + ((hash & 0xffff) / 0xffff) * spanX,
      cy: padding + (((hash >>> 16) & 0xffff) / 0xffff) * spanY,
      r:
        largest === 0
          ? minRadius
          : minRadius + Math.sqrt(count / largest) * (maxRadius - minRadius),
    };
  });

  // A chain through the dots in descending-count order. Enough to read as a graph;
  // a true edge layout would need real topology, which BlockStats deliberately does
  // not carry (it holds a handful of integers, not a subgraph).
  const edges: ConstellationEdge[] = [];
  if (stats.edges > 0) {
    for (let i = 1; i < dots.length; i += 1) {
      const from = dots[i - 1]!;
      const to = dots[i]!;
      edges.push({ x1: from.cx, y1: from.cy, x2: to.cx, y2: to.cy });
    }
  }

  return { dots, edges };
};
