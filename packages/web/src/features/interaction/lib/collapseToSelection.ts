import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { byId } from "@/entities/query/model/derivedQuery";
import {
  slugifyHandle,
  uniqueHandle,
  type NamedQuery,
} from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * Anchor-based collapse: keep the selection and its `hops`-hop neighbourhood,
 * hide everything else: chains, fans, and cyclic/interconnected clusters alike,
 * which degree-based collapse can never reach. Unlike hub collapse this makes no
 * "is it junk?" judgement; it keeps a legible local view around what you care
 * about. Fully reversible (one transient query) and connector-agnostic.
 */
export const COLLAPSE_TO_SELECTION_QUERY_ID = "collapse-to-selection";

/** Selection ∪ its neighbourhood out to `hops`. Pure BFS over the graph. */
export const selectionKeepSet = (
  brain: GraphologyBrain,
  selectedIds: Iterable<string>,
  hops: number
): Set<string> => {
  const graph = brain.graph;
  const keep = new Set<string>();
  let frontier: string[] = [];
  for (const id of selectedIds) {
    if (graph.hasNode(id) && !keep.has(id)) {
      keep.add(id);
      frontier.push(id);
    }
  }
  for (let hop = 0; hop < hops; hop++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const neighborId of graph.neighbors(id)) {
        if (!keep.has(neighborId)) {
          keep.add(neighborId);
          next.push(neighborId);
        }
      }
    }
    if (next.length === 0) break;
    frontier = next;
  }
  return keep;
};

/**
 * Collapse the scene down to the selection's neighbourhood. Mints (or, for an
 * empty selection, disables) one transient hide query whose source is
 * `not(byId(keep))`, so any node outside the kept set is hidden, including nodes
 * expanded in later, which keeps the focused view stable. Returns the kept ids.
 */
export const collapseToSelection = (
  brain: GraphologyBrain,
  selectedIds: Iterable<string>,
  hops = 1
): string[] => {
  const store = useNamedQueryStore.getState();
  const existing = store.queries.find((q) => q.id === COLLAPSE_TO_SELECTION_QUERY_ID);

  const keep = selectionKeepSet(brain, selectedIds, hops);
  const keepIds = [...keep].sort();

  if (keepIds.length === 0) {
    if (existing) store.setEnabled(COLLAPSE_TO_SELECTION_QUERY_ID, false);
    return [];
  }

  const anchorSlug = slugifyHandle(keepIds[0] ?? "selection");
  const handle =
    existing?.handle ??
    uniqueHandle(
      `collapse_to_selection_${anchorSlug}`,
      queryHandleSet(store.queries)
    );

  const query: NamedQuery = {
    id: COLLAPSE_TO_SELECTION_QUERY_ID,
    handle,
    label: "Collapsed to selection",
    origin: "system",
    transient: true,
    action: "hide",
    target: "nodes",
    enabled: true,
    producer: {
      kind: "pipeline",
      source: { kind: "not", source: byId(keepIds) },
      effectors: [],
    },
  };
  store.upsert(query);
  return keepIds;
};
