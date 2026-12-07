import { useNamedQueryStore } from "../store/namedQueryStore";

import type { EditableAction } from "@/entities/query/model/derivedQuery";
import type { ActionBinding, BindingAction } from "@/entities/query/model/unifiedQuery";

export const upsertQueryAction = (binding: ActionBinding) => {
  const namedStore = useNamedQueryStore.getState();
  const query = namedStore.queries.find((q) => q.id === binding.queryId);
  if (query) {
    namedStore.upsert({
      ...query,
      action: binding.action,
      enabled: binding.enabled,
      transient: binding.transient,
      params: binding.params,
      origin: binding.origin,
    });
  } else {
    namedStore.upsert({
      id: binding.queryId,
      handle: `autogen_${binding.queryId.replace(/[^a-zA-Z0-9]/g, "")}`,
      producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
      action: binding.action,
      enabled: binding.enabled,
      transient: binding.transient,
      params: binding.params,
      origin: binding.origin,
    });
  }
};

export const removeQueryAction = (queryId: string) => {
  const namedStore = useNamedQueryStore.getState();
  const query = namedStore.queries.find((q) => q.id === queryId);
  if (query) {
    const nextQuery = { ...query };
    delete nextQuery.action;
    namedStore.upsert(nextQuery);
  }
};

export const setQueryActionEnabled = (queryId: string, enabled: boolean) => {
  useNamedQueryStore.getState().setEnabled(queryId, enabled);
};

export const setQueryAction = (queryId: string, action: EditableAction) => {
  useNamedQueryStore.getState().setAction(queryId, action as BindingAction);
};

export const clearQueryActions = () => {
  const namedStore = useNamedQueryStore.getState();
  const nextQueries = namedStore.queries.map((q) => {
    const next = { ...q };
    delete next.action;
    return next;
  });
  namedStore.setAll(nextQueries);
};
