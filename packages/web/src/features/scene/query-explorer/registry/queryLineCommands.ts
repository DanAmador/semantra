import { collectDeletionClosure, deleteQueryRow, setRowEnabled } from "./queryRowCommands";
import type { QueryListItem } from "./useQueryRegistry";

import { groupingQueries } from "@/entities/query/command/groupingCommands";
import { groupingRefsOf, withoutUnreferencedCopies } from "@/entities/query/model/liveGrouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

/**
 * A query's switch and remove control from outside the Scene Queries Panel's rows (the toolbar's
 * Group toggle, a Dataset's row, a frozen copy's Remove) run the Panel's own row commands, so every
 * surface switches and deletes a query the same way: a materializing query despawns and respawns its
 * subgraph, an appearance binding flips its `enabled`, and a delete takes its dependents with it in
 * one undo step.
 */

/** The row the panel's commands read: only its id and lane matter to them. */
const rowFor = (query: NamedQuery): QueryListItem => ({
  id: query.id,
  type: query.action !== undefined ? "appearance" : query.producer.kind === "remote" ? "structural" : "named",
  badge: "",
  label: query.label ?? query.handle,
  summary: "",
  status: "idle",
  count: 0,
  nodeIds: [],
  enabled: query.enabled !== false,
  canToggleEnabled: true,
  system: false,
  parentIds: [],
});

export const setLineEnabled = (query: NamedQuery, enabled: boolean): void => setRowEnabled(rowFor(query), enabled);

/**
 * Removes the line and what depends on it, then the frozen copies that lost their last reference
 * to it (a Group's hide was the only thing naming its copy): one synchronous run, so one undo
 * step. Only the copies the removed queries named are asked about (scene-chrome R22, CR6); a copy
 * nobody just stopped referencing stays listed until removed by hand.
 */
export const removeLine = (query: NamedQuery): void => {
  const before = useNamedQueryStore.getState().queries;
  const lines = groupingQueries(before);
  const candidates = new Set<string>();
  for (const gone of collectDeletionClosure(query, before)) {
    for (const id of groupingRefsOf(gone, lines)) candidates.add(id);
  }
  deleteQueryRow(rowFor(query));
  if (candidates.size === 0) return;
  const store = useNamedQueryStore.getState();
  const kept = new Set(
    withoutUnreferencedCopies(store.queries, useSequenceStore.getState().sequences, candidates).map((entry) => entry.id)
  );
  const swept = store.queries.filter((entry) => !kept.has(entry.id)).map((entry) => entry.id);
  if (swept.length > 0) store.upsertMany([], swept);
};
