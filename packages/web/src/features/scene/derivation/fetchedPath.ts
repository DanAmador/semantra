import { pathThrough } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";

/**
 * A path fetched from a source (Wikidata, a dropped file, later a big file's index) reads as a path
 * drawn in the Scene (ticket semantra/load-by-query/266). The fetch brings the route's nodes and
 * links into the Scene; this is the path Query that then holds them: the same `path` Source a
 * path drawn among Scene nodes is, from the route's first node to its last, bounded by the route's
 * own length. So `evaluateTraversal` marks its links as the path, rings its stops, and
 * `selectPathFocus` fades the rest, with no second code path for fetched routes.
 */
export interface FetchedRoute {
  /** The route's Scene node ids, first stop to last (a fetch payload's `nodes`, in order). */
  nodeIds: readonly string[];
}

export const fetchedPathQuery = (route: FetchedRoute, { id, label }: { id: string; label: string }): NamedQuery | null => {
  if (route.nodeIds.length < 2) return null;
  return {
    id,
    handle: id.replace(/[^a-zA-Z0-9_]/g, "_"),
    label,
    origin: "user",
    action: "highlight",
    target: "both",
    enabled: true,
    labelsEnabled: true,
    producer: {
      kind: "pipeline",
      // Every node of the route is a stop, in order, so the Scene's own shortest route between
      // neighbours is the fetched one whatever else is drawn (a same-length tie elsewhere cannot swap it).
      source: pathThrough(route.nodeIds.map((id) => [id]), [], { maxHops: 1 }),
      effectors: [],
    },
  } as NamedQuery;
};
