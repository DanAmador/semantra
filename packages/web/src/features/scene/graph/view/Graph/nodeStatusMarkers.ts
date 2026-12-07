import { encodeCompoundId } from "@/entities/query/model/compoundId";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { QueryProjection } from "@/entities/query/model/queryProjection";
import type { BindingAction } from "@/entities/query/model/unifiedQuery";
import {
  cleanupQueryIdForAnchor,
  selectCollapsedCleanupAnchors,
} from "@/features/interaction/lib/cleanupGraph";
import type { SceneTheme } from "@/features/scene/canvas/sceneTheme";

type StatusAction = Extract<BindingAction, "hide" | "pin">;

/**
 * A visual status is always witnessed by the query that causes it. This is a
 * renderer descriptor, not a second stringly-typed status protocol.
 */
export interface NodeStatusMarker {
  readonly nodeId: string;
  readonly sourceQueryId: NamedQuery["id"];
  readonly action: StatusAction;
  readonly text: string;
  readonly verticalOffset: number;
  readonly horizontalOffset: number;
}

/**
 * A status marker's colours in the active theme (#223): one solid mark in the theme's ink with a
 * halo of the canvas's own colour, so it reads the same on paper and on the dark canvas, and is
 * never the signal colour a selection ring wears.
 */
export const statusMarkerColors = (theme: SceneTheme): { color: string; outlineColor: string } => ({
  color: theme.ink,
  outlineColor: theme.background,
});

declare const nodeStatusMarkerKeyBrand: unique symbol;
export type NodeStatusMarkerKey = string & {
  readonly [nodeStatusMarkerKeyBrand]: true;
};

/** A stable renderer key derived solely from query witness + node + typed action. */
export const nodeStatusMarkerKey = (marker: NodeStatusMarker): NodeStatusMarkerKey =>
  encodeCompoundId([
    marker.sourceQueryId,
    marker.nodeId,
    marker.action,
  ]) as NodeStatusMarkerKey;

const selectNodeStatusMarkersUncached = (
  queries: readonly NamedQuery[]
): NodeStatusMarker[] => {
  const markers: NodeStatusMarker[] = [];
  const pinnedNodeIds = new Set<string>();

  for (const query of queries) {
    // Pin queries currently use `byId`; preserving that explicit witness means
    // a marker can always name the exact Scene Query that fixed the node.
    if (
      query.enabled !== false &&
      query.action === "pin" &&
      query.producer.kind === "pipeline" &&
      query.producer.source.kind === "byId"
    ) {
      for (const nodeId of query.producer.source.ids) {
        if (pinnedNodeIds.has(nodeId)) continue;
        pinnedNodeIds.add(nodeId);
        markers.push({
          nodeId,
          sourceQueryId: query.id,
          action: query.action,
          // A map pin pointing at its node, in the label font: an emoji would send troika to a CDN (#223).
          text: "▼",
          verticalOffset: 26,
          horizontalOffset: 24,
        });
      }
    }
  }

  for (const summary of selectCollapsedCleanupAnchors(queries)) {
    markers.push({
      nodeId: summary.anchorId,
      sourceQueryId: cleanupQueryIdForAnchor(summary.anchorId),
      action: "hide",
      text: `+${summary.nodeCount}`,
      verticalOffset: 42,
      horizontalOffset: 0,
    });
  }

  return markers.sort((left, right) =>
    nodeStatusMarkerKey(left).localeCompare(nodeStatusMarkerKey(right))
  );
};

const markerCache = new WeakMap<readonly NamedQuery[], NodeStatusMarker[]>();

/** Pure query projection consumed by the always-on node-status overlay. */
export const selectNodeStatusMarkers: QueryProjection<NodeStatusMarker[]> = (queries) => {
  const cached = markerCache.get(queries);
  if (cached) return cached;
  const markers = selectNodeStatusMarkersUncached(queries);
  markerCache.set(queries, markers);
  return markers;
};
