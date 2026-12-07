/**
 * Thumbnails need counts, and counts come from a block having actually run.
 *
 * Stats NEVER persist. They are observations about data, and `WorkspaceDocV1`
 * stores decisions only (rule 6). A sequence arriving from a shared link has no
 * stats and fills them in as you scrub. Storing a few integers per block rather
 * than an image is also what makes this cheap enough to recompute freely.
 */
export interface BlockStats {
  nodes: number;
  edges: number;
  kinds: Array<{ kind: string; count: number }>;
}

/**
 * Structural view of the brain's `CountsSnapshot`
 * (`packages/core/src/brain/features/counts.ts`). Typed here rather than imported
 * so this model file keeps no `@semantra/core` dependency; the real snapshot is
 * structurally assignable.
 */
export interface BlockStatsCounts {
  nodeCountsByKind: Record<string, number>;
  linkCountsByKind: Record<string, number>;
}

const sum = (record: Record<string, number>): number =>
  Object.values(record).reduce((total, n) => total + n, 0);

/**
 * Pure over the brain's incrementally-maintained counts. No graph walk.
 *
 * Uses TOTAL counts, not the `active*` variants: a block declares which queries
 * materialize, whereas `active` additionally reflects hide/dim projections, which
 * would make the same block report different numbers depending on unrelated
 * visibility toggles the sequence never touched.
 *
 * Kinds come out sorted by descending count, ties broken by name, so identical
 * stats always produce an identical order. The constellation layout depends on
 * that determinism.
 */
export const deriveBlockStats = (counts: BlockStatsCounts): BlockStats => ({
  nodes: sum(counts.nodeCountsByKind),
  edges: sum(counts.linkCountsByKind),
  kinds: Object.entries(counts.nodeCountsByKind)
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind)),
});
