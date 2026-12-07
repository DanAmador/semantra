import {
  ensureSelectionSingleton,
  SELECTION_SINGLETON_ID,
} from "./selectionLayerCommands";
import { plainPart, useSelectionPartsStore, type SelectionPart } from "./selectionParts";
import { useSelectionStore } from "./selectionStore";

import { byId } from "@/entities/query/model/derivedQuery";
import { selectActiveQueryId } from "@/entities/query/model/queryProjection";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import {
  resolveSelectionMode,
  type SelectionMode,
  type SelectionModeInput,
} from "@/shared/lib/setOperations";


export type SelectionTarget = "nodes" | "edges" | "all";

const toSet = (input: string | string[] | Set<string>): Set<string> => {
  if (input instanceof Set) return new Set(input);
  return new Set(Array.isArray(input) ? input : [input]);
};

/**
 * Stamp the node selection into its durable query: route into the active query when it
 * is a `byId`-source pipeline (singleton or promoted selection); a generator/compound/
 * structural pipeline must never be mutated this way, so fall through to the singleton.
 */
const stampSelectionQuery = (ids: Set<string>, mode: SelectionMode): void => {
  const namedStore = useNamedQueryStore.getState();
  const activeQueryId = selectActiveQueryId(namedStore.queries);
  const activeQuery = activeQueryId
    ? namedStore.queries.find((q) => q.id === activeQueryId)
    : undefined;
  const activeIsByIdPipeline =
    activeQuery?.producer.kind === "pipeline" &&
    activeQuery.producer.source.kind === "byId";

  // `ensureSelectionSingleton` also sets the singleton active, so only fall
  // through when the active query is not a stampable byId pipeline.
  const stampTargetId = activeIsByIdPipeline
    ? activeQueryId!
    : ensureSelectionSingleton();

  // Re-read the store: ensureSelectionSingleton may have just created it.
  const store = useNamedQueryStore.getState();
  const query = store.queries.find((q) => q.id === stampTargetId);
  if (query && query.producer.kind === "pipeline" && query.producer.source.kind === "byId") {
    const currentIds = new Set(query.producer.source.ids);
    if (mode === "replace") {
      currentIds.clear();
      ids.forEach((id) => currentIds.add(id));
    } else if (mode === "remove") {
      ids.forEach((id) => currentIds.delete(id));
    } else {
      ids.forEach((id) => currentIds.add(id));
    }
    store.upsert({
      ...query,
      producer: {
        ...query.producer,
        source: byId(Array.from(currentIds)),
      },
    });
  }
};

/**
 * Every node-selection mutation atomically updates both the transient `selectionStore`
 * (the set `useDerivationSync` paints `isActive` from) and the durable selection query's
 * `byId` source, so no caller can diverge the two. Edge selection stays store-only.
 *
 * `part` names what the gesture picked (a Group's members, a box), for a path through the
 * selection's parts (`selectionParts.ts`); without it the ids are a node or a box.
 */
export const selectNode = (
  ids: string | string[] | Set<string>,
  mode?: SelectionModeInput,
  part?: Omit<SelectionPart, "nodeIds">
): void => {
  const idSet = toSet(ids);
  const resolved = resolveSelectionMode(mode, "replace");
  useSelectionStore.getState().applyNodes(idSet, mode);
  useSelectionPartsStore.getState().record(part ? { ...part, nodeIds: [...idSet] } : plainPart(idSet), resolved);
  stampSelectionQuery(idSet, resolved);
};

export const selectEdge = (
  keys: string | string[] | Set<string>,
  mode?: SelectionModeInput
): void => {
  useSelectionStore.getState().applyEdges(toSet(keys), mode);
};

export const clearSelection = (target: SelectionTarget = "all"): void => {
  useSelectionStore.getState().clear(target);

  if (target === "nodes" || target === "all") {
    useSelectionPartsStore.getState().clear();
    const namedStore = useNamedQueryStore.getState();
    const query = namedStore.queries.find((q) => q.id === SELECTION_SINGLETON_ID);
    // Only empty an existing singleton; a virgin scene with no selection
    // query yet stays a no-op (do not create it here).
    if (query && query.producer.kind === "pipeline" && query.producer.source.kind === "byId") {
      namedStore.upsert({
        ...query,
        producer: {
          ...query.producer,
          source: byId([]),
        },
      });
    }
  }
};
