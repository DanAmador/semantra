import { isLiveGrouping } from "./groupingIds";
import type { NamedQuery } from "./namedQuery";
import { isNoteGroupsQuery, noteGroupSinks, type NoteGroupsQuery } from "./noteGroups";

/**
 * The Scene has one grouping at a time (owner ruling, Dec 30): the ordinary one (the live Group by,
 * or a kept line that still arranges or outlines) or one "Group by meaning". Both at once cut the
 * folder areas to scraps under the magnets. The store applies this in every write that switches one
 * on, so a menu, a command, a row, a Block and a loaded Workspace all agree, in one undo step.
 */

const isOn = (query: NamedQuery): boolean => query.enabled !== false;

const isDrawnGrouping = (query: NamedQuery): boolean =>
  query.producer.kind === "grouping" &&
  (isLiveGrouping(query) || query.producer.arrange === true || query.producer.outline === true);

/** Whether it is on and groups the Scene, one way or the other. */
export const groupsScene = (query: NamedQuery): boolean => isOn(query) && (isNoteGroupsQuery(query) || isDrawnGrouping(query));

/** The "Group by meaning" that is on, or null. */
export const activeNoteGroups = (queries: readonly NamedQuery[]): NoteGroupsQuery | null =>
  queries.find((query): query is NoteGroupsQuery => isOn(query) && isNoteGroupsQuery(query)) ?? null;

/**
 * `next` with every grouping but the one just switched on (against `previous`) off, a "Group by
 * meaning" with its sinks. When one write brings both kinds, meaning stays: a person asked for it,
 * and a Dataset opens with the other by itself. The same array when nothing has to go off.
 */
export const withOneGrouping = (previous: readonly NamedQuery[], next: NamedQuery[]): NamedQuery[] => {
  const wasOn = new Set(previous.filter(groupsScene).map(({ id }) => id));
  const cameOn = next.filter((query) => groupsScene(query) && !wasOn.has(query.id));
  const winner = cameOn.filter(isNoteGroupsQuery).at(-1) ?? cameOn.at(-1);
  if (!winner) return next;
  // Ordinary lines share the Scene by their own switches (`resolveGroupingFlagHolders`).
  const byMeaning = isNoteGroupsQuery(winner);
  const off = new Set<string>();
  for (const query of next) {
    if (query.id === winner.id || !groupsScene(query) || (!byMeaning && !isNoteGroupsQuery(query))) continue;
    off.add(query.id);
    if (isNoteGroupsQuery(query)) for (const sink of noteGroupSinks(next, query.id)) off.add(sink.id);
  }
  return off.size === 0 ? next : next.map((query) => (off.has(query.id) && isOn(query) ? { ...query, enabled: false } : query));
};
