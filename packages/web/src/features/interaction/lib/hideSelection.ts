import { generateUUID } from "@semantra/core";
import { toast } from "sonner";

import { useGraphStore } from "@/entities/brain/store";
import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { byId } from "@/entities/query/model/derivedQuery";
import { slugifyHandle, uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { undoIfLatest } from "@/features/interaction/state/queryHistoryStore";
import { getDisplayLabel } from "@/features/scene/panels/modules/NodeDetails/nodeIdDisplay";

/**
 * The `H` shortcut (#59): hide the given node ids by minting a user-authored
 * `hide` query, never by writing `active`/visibility directly (AGENTS.md's
 * single lever — derivation is the only painter). Mirrors `pinNodes.ts`'s
 * shape exactly: each press mints a fresh, independently toggleable/removable
 * query rather than merging into a prior one, so the Scene Queries panel
 * keeps an honest "what is hidden and why" history.
 */
const hideQuery = (ids: readonly string[]): NamedQuery => {
  const store = useNamedQueryStore.getState();
  return {
    // A UUID, not a timestamp ordinal (unlike `pinNodes.ts`'s `pin:${Date.now()...}`):
    // two `H` presses in the same millisecond must still mint two distinct
    // queries rather than the second silently overwriting the first via
    // `upsert`'s id match.
    id: `hide:${generateUUID()}`,
    handle: uniqueHandle(`hidden_${slugifyHandle(ids.join("_"))}`, queryHandleSet(store.queries)),
    label: `Hidden nodes (${ids.length})`,
    role: "selection",
    origin: "user",
    action: "hide",
    target: "nodes",
    enabled: true,
    producer: { kind: "pipeline", source: byId(ids), effectors: [] },
  };
};

const hideNoticeText = (ids: readonly string[]): string => {
  if (ids.length === 1) {
    const id = ids[0]!;
    const graph = useGraphStore.getState().brain.graph;
    const attrs = graph.hasNode(id) ? graph.getNodeAttributes(id) : undefined;
    const label = getDisplayLabel({ label: attrs?.label, type: attrs?.type }, id);
    return `Hid ${label}`;
  }
  return `Hid ${ids.length} nodes`;
};

/** No-op on an empty selection: pressing `H` with nothing selected mints nothing. */
export const hideSelectedNodes = (ids: Iterable<string>): void => {
  const uniqueIds = Array.from(new Set(ids)).sort();
  if (uniqueIds.length === 0) return;
  const query = hideQuery(uniqueIds);
  useNamedQueryStore.getState().upsert(query);
  toast(hideNoticeText(uniqueIds), {
    action: {
      label: "Undo",
      onClick: () => {
        void undoIfLatest(query.id);
      },
    },
  });
};
