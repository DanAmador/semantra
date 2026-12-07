import { generateUUID } from "@semantra/core";

import { upsertQueryAction, removeQueryAction } from "@/entities/query/command/actionBindingCommands";
import { byId } from "@/entities/query/model/derivedQuery";
import { selectActiveQueryId } from "@/entities/query/model/queryProjection";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { nextHandle } from "@/features/scene/query-explorer/builder/utils";


/** Fixed id for the single, ever-present click-selection query. */
export const SELECTION_SINGLETON_ID = "selection:current";

/**
 * Ensure the singleton selection NamedQuery exists; create it only if missing.
 * Idempotent, calling this repeatedly never spawns duplicates. This replaces
 * the old per-click `createSelectionLayer` auto-create path.
 */
export const ensureSelectionSingleton = (): string => {
  const namedStore = useNamedQueryStore.getState();
  const existing = namedStore.queries.find((q) => q.id === SELECTION_SINGLETON_ID);
  if (existing) {
    namedStore.setActiveQuery(SELECTION_SINGLETON_ID);
    return SELECTION_SINGLETON_ID;
  }

  namedStore.upsert({
    id: SELECTION_SINGLETON_ID,
    handle: "selection",
    label: "Selection",
    producer: {
      kind: "pipeline",
      source: byId([]),
      effectors: [],
    },
    origin: "user",
  });

  upsertQueryAction({
    queryId: SELECTION_SINGLETON_ID,
    action: "label",
    enabled: true,
    origin: "user",
  });

  namedStore.setActiveQuery(SELECTION_SINGLETON_ID);
  return SELECTION_SINGLETON_ID;
};

/**
 * Explicit "promote selection" path, mints a brand-new, distinctly-handled
 * label layer (used from UI affordances, not the per-click flow).
 */
export const createNamedSelectionLayer = (label?: string): string => {
  const id = `selection:${generateUUID()}`;
  const taken = new Set(
    useNamedQueryStore.getState().queries.map((q) => q.handle)
  );
  const handle = nextHandle(taken, "selection");
  const ordinal = handle.split("-")[1] ?? "1";

  useNamedQueryStore.getState().upsert({
    id,
    handle,
    label: label ?? `Selection ${ordinal}`,
    producer: {
      kind: "pipeline",
      source: byId([]),
      effectors: [],
    },
    origin: "user",
  });

  upsertQueryAction({
    queryId: id,
    action: "label",
    enabled: true,
    origin: "user",
  });

  useNamedQueryStore.getState().setActiveQuery(id);
  return id;
};

export const renameSelectionLayer = (id: string, label: string): void => {
  const namedStore = useNamedQueryStore.getState();
  const query = namedStore.queries.find((q) => q.id === id);
  if (!query) return;
  namedStore.upsert({ ...query, label });
};

export const removeSelectionLayer = (id: string): void => {
  const namedStore = useNamedQueryStore.getState();
  const query = namedStore.queries.find((q) => q.id === id);
  if (query) {
    namedStore.removeByHandle(query.handle);
  }
  removeQueryAction(id);
  if (selectActiveQueryId(namedStore.queries) === id) {
    namedStore.setActiveQuery(null);
  }
};
