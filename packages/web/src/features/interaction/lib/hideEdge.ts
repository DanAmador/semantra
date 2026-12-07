import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { byEdgeId } from "@/entities/query/model/derivedQuery";
import { slugifyHandle, uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * Hiding one connection (the inspector's eye on a connection row) through a hide Query, as `H`
 * hides nodes (`hideSelection.ts`): the derivation turns the link off, so undo, Timeline Blocks
 * and saved scenes carry it. Before, the eye wrote the edge's `active` directly, a second writer
 * the derivation fought (docs/research/tool-seams.md, 2a #5).
 */

/** The hide Query for one connection, by its edge key. */
export const edgeHideQueryId = (edgeKey: string): string => `hide-edge:${edgeKey}`;

/** Whether a hide Query hides this connection. */
export const isEdgeHidden = (queries: readonly NamedQuery[], edgeKey: string): boolean =>
  queries.some((query) => query.id === edgeHideQueryId(edgeKey) && query.enabled !== false);

/** Hide one connection, or show it again when it is hidden. */
export const toggleEdgeHidden = (edgeKey: string, label: string): void => {
  const store = useNamedQueryStore.getState();
  const existing = store.queries.find((query) => query.id === edgeHideQueryId(edgeKey));
  if (existing) {
    store.removeByHandle(existing.handle);
    return;
  }
  hideEdge(edgeKey, label);
};

/** Hide one connection (a no-op when it is hidden already). */
export const hideEdge = (edgeKey: string, label: string): void => {
  const store = useNamedQueryStore.getState();
  if (store.queries.some((query) => query.id === edgeHideQueryId(edgeKey))) return;
  store.upsert({
    id: edgeHideQueryId(edgeKey),
    handle: uniqueHandle(`hidden_${slugifyHandle(label)}`, queryHandleSet(store.queries)),
    label: `Hidden connection: ${label}`,
    role: "selection",
    origin: "user",
    action: "hide",
    target: "edges",
    enabled: true,
    producer: { kind: "pipeline", source: byEdgeId([edgeKey]), effectors: [] },
  });
};
