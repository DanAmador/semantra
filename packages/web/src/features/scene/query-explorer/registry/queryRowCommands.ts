import type { QueryListItem } from "./useQueryRegistry";

import { removeQueryAction, setQueryActionEnabled } from "@/entities/query/command/actionBindingCommands";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { collectQueryDependents } from "@/entities/query/model/queryDependencies";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { removeStructuralQuery, setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";


export const setRowEnabled = (item: QueryListItem, enabled: boolean): void => {
  if (item.type === "appearance") setQueryActionEnabled(item.id, enabled);
  else void setStructuralEnabled(item.id, enabled);
};

const removeQueryRow = (item: QueryListItem): void => {
  const query = useNamedQueryStore.getState().queries.find((candidate) => candidate.id === item.id);
  const kind = query?.producer.kind;
  // A sink's scores, and the sinks of a "Group by meaning", are kept beside the query list.
  const hasMore = kind === "compound" || kind === "remote" || kind === "sink" || kind === "noteGroups";
  if (item.type === "structural" || hasMore) {
    removeStructuralQuery(item.id);
  } else if (query) {
    useNamedQueryStore.getState().removeByHandle(query.handle);
  } else {
    removeQueryAction(item.id);
  }
};

export const deleteQueryRow = (item: QueryListItem): void => {
  const store = useNamedQueryStore.getState();
  const root = store.queries.find((candidate) => candidate.id === item.id);
  if (!root) return;
  const closure = collectDeletionClosure(root, store.queries);
  const handles = new Set<string>();
  const collectHandles = (query: NamedQuery) => {
    handles.add(query.handle);
    if (query.producer.kind === "compound") query.producer.children.forEach(collectHandles);
  };
  closure.forEach(collectHandles);
  // Undo is Cmd+Z (#74, `queryHistoryStore.ts`): the whole closure below is one
  // synchronous run, so the history records it as ONE step, statuses included,
  // and restores it from cache. There is deliberately no second, one-slot
  // restore path beside it (the old `undoLastQueryDelete`), which re-inserted
  // queries behind the history's back and double-undid.
  // Delete leaves first, so the store's dangling-reference guard never creates
  // transient error rows for queries that are themselves about to disappear.
  for (const query of [...closure].reverse()) {
    const row = { ...item, id: query.id, type: query.action ? "appearance" : "named" } as QueryListItem;
    removeQueryRow(row);
  }
  // Compound children are intentionally not registered as top-level named
  // queries, so remove their runtime-only statuses explicitly with the parent.
  useNamedQueryStore.setState((state) => {
    const status = { ...state.status };
    for (const handle of handles) delete status[handle];
    return { status };
  });
};

/** Parent-before-dependent closure over both result references and parentId. */
export const collectDeletionClosure = (root: NamedQuery, queries: readonly NamedQuery[]): NamedQuery[] => [
  root,
  ...collectQueryDependents(root, queries),
];
