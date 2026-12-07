import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { byId, byKind, type Source } from "@/entities/query/model/derivedQuery";
import { uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * A Grouping's fold (owner, 2026-09-29): a big containment Dataset (a CAD assembly of thousands
 * of parts) opens as its assemblies, its leaf kind hidden, and a Group opened on demand shows its
 * members. One user `hide` query per Grouping line, under the line (removing the line removes
 * it): every node of the leaf kind, but the members of opened Groups. It lists, switches and
 * saves like any query, so switching it off shows every part.
 */

const FOLD_PREFIX = "group-fold:";

/** Named constructor (AGENTS.md rule 10): the fold query of one Grouping line. */
export const groupFoldQueryId = (groupingQueryId: string): string => `${FOLD_PREFIX}${groupingQueryId}`;

interface Fold {
  query: NamedQuery;
  kind: string;
  opened: ReadonlySet<string>;
}

const foldSource = (kind: string, opened: readonly string[]): Source =>
  opened.length === 0 ? byKind(kind) : { kind: "and", sources: [byKind(kind), { kind: "not", source: byId(opened) }] };

/** The fold's kind and opened members, read back from the query it wrote. */
const readFold = (queries: readonly NamedQuery[], groupingQueryId: string): Fold | null => {
  const query = queries.find((entry) => entry.id === groupFoldQueryId(groupingQueryId));
  if (!query || query.producer.kind !== "pipeline") return null;
  const source = query.producer.source;
  if (source.kind === "byKind") return { query, kind: source.nodeKind, opened: new Set() };
  if (source.kind !== "and") return null;
  const [kind, not] = source.sources;
  if (kind?.kind !== "byKind" || not?.kind !== "not" || not.source.kind !== "byId") return null;
  return { query, kind: kind.nodeKind, opened: new Set(not.source.ids) };
};

const writeFold = (groupingQueryId: string, kind: string, opened: readonly string[], existing?: NamedQuery): void => {
  const store = useNamedQueryStore.getState();
  store.upsert({
    id: groupFoldQueryId(groupingQueryId),
    handle: existing?.handle ?? uniqueHandle("folded", queryHandleSet(store.queries)),
    label: `Folded: every ${kind} inside its Group`,
    origin: "user",
    action: "hide",
    target: "nodes",
    enabled: existing?.enabled ?? true,
    parentId: groupingQueryId,
    producer: { kind: "pipeline", source: foldSource(kind, opened), effectors: [] },
  });
};

/** Folds every node of `kind` into its Groups, all Groups closed. */
export const foldGroupingKind = (groupingQueryId: string, kind: string): void =>
  writeFold(groupingQueryId, kind, []);

/** Opens a Group: its members leave the fold. No write when they are all open already. */
export const openFoldedMembers = (groupingQueryId: string, memberIds: Iterable<string>): void => {
  const fold = readFold(useNamedQueryStore.getState().queries, groupingQueryId);
  if (!fold) return;
  const opened = new Set(fold.opened);
  for (const id of memberIds) opened.add(id);
  if (opened.size === fold.opened.size) return;
  writeFold(groupingQueryId, fold.kind, [...opened].sort(), fold.query);
};

/** Whether the Group still has folded members: the fold is on and some member is not open. */
export const isGroupFolded = (
  queries: readonly NamedQuery[],
  groupingQueryId: string,
  memberIds: readonly string[]
): boolean => {
  const fold = readFold(queries, groupingQueryId);
  if (!fold || fold.query.enabled === false) return false;
  return memberIds.some((id) => !fold.opened.has(id));
};

/** The kinds an enabled fold hides right now (whatever Groups are open): the Filters show them hidden. */
export const foldedKinds = (queries: readonly NamedQuery[]): Set<string> => {
  const kinds = new Set<string>();
  for (const query of queries) {
    if (!query.id.startsWith(FOLD_PREFIX) || query.enabled === false) continue;
    const fold = readFold([query], query.id.slice(FOLD_PREFIX.length));
    if (fold) kinds.add(fold.kind);
  }
  return kinds;
};

/**
 * Showing a kind in the Filters shows all of it: every enabled fold of that kind switches off.
 * Switched off, not removed, so it stays a line in the Queries dock and can go back on.
 */
export const unfoldKinds = (kinds: readonly string[]): void => {
  const store = useNamedQueryStore.getState();
  const wanted = new Set(kinds);
  for (const query of store.queries) {
    if (!query.id.startsWith(FOLD_PREFIX) || query.enabled === false) continue;
    const fold = readFold([query], query.id.slice(FOLD_PREFIX.length));
    if (fold && wanted.has(fold.kind)) store.setEnabled(query.id, false);
  }
};
