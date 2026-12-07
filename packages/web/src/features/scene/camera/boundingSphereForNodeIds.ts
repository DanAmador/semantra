import { Sphere, Vector3, type Vector3Like } from "three";

import { clampFramingSphere, type FramingScale } from "@/features/scene/camera/framingRadius";

/**
 * Resolves a node id to its current world position, or null when the node has no
 * live position (hidden, pruned from the render pool, or never materialized).
 * `NodeGpuPool.readPosition` is the production implementation; kept as an injected
 * function so this stays framework-free and reusable wherever "frame this set of
 * node ids" is needed — fly-to focus today, query-result and timeline-block
 * framing next.
 */
export type NodePositionLookup = (nodeId: string) => Vector3Like | null;

/**
 * Bounding sphere of a set of node ids, read from their live positions right now
 * (never a cached/derived radius). Pure and framework-free: fly-to focus,
 * query-result framing, and timeline-block framing can all resolve their "what do
 * I need to fit in view" sphere through this one seam, each supplying its own
 * position lookup. Ids that don't resolve to a position are skipped rather than
 * failing the whole frame. Returns null only when nothing resolved at all (e.g. an
 * empty scene) — callers should treat that as "nothing to frame", not fall back to
 * the origin.
 *
 * The result always goes through the shared framing clamp
 * (`clampFramingSphere`): a single node, or a few nodes packed close together,
 * would otherwise be a near-zero sphere that flies the camera almost into the
 * node. `scale` lets the minimum grow with the framed nodes' size and the
 * scene's size; without it the plain floor applies.
 *
 * Deliberately the FULL bounding sphere, every point included however far
 * (H2 fix round 1 / controller ruling): the 95th-percentile robust radius
 * is Fit-only (`framingScale.ts`'s `boundingSphereOfSimulationNodes`, used
 * by `fitCameraToGraph.ts`) — the F key and Fit button with nothing
 * selected. This helper backs query-result auto-framing, timeline-block
 * framing, double-click neighbourhood focus, and "frame selection", all of
 * which promise every one of their ids is in frame (#57's "frame every
 * result" contract) — clipping the farthest ~5% at 20+ points would exclude
 * genuine nodes, not physics outliers.
 */
export const boundingSphereForNodeIds = (
  nodeIds: Iterable<string>,
  getPosition: NodePositionLookup,
  scale?: FramingScale
): Sphere | null => {
  const points: Vector3[] = [];
  for (const nodeId of nodeIds) {
    const position = getPosition(nodeId);
    if (!position) continue;
    points.push(new Vector3(position.x, position.y, position.z));
  }

  if (points.length === 0) return null;

  return clampFramingSphere(new Sphere().setFromPoints(points), scale);
};
