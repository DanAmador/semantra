import type { NamedQuery, NoteGroupsProducer } from "./namedQuery";
import { readDatasetAnchorSinkId } from "./semanticQuery";

import { clamp } from "@/shared/lib/math";

/** How many groups "Group by meaning" makes (owner ruling, #301): 2 to 12, 6 unless asked otherwise. */
export const MIN_NOTE_GROUPS = 2;
export const MAX_NOTE_GROUPS = 12;
export const DEFAULT_NOTE_GROUPS = 6;

export const NOTE_GROUPS_LABEL = "Group by meaning";

export type NoteGroupsQuery = NamedQuery & { producer: NoteGroupsProducer };

export const isNoteGroupsQuery = (query: NamedQuery): query is NoteGroupsQuery => query.producer.kind === "noteGroups";

export const clampNoteGroupCount = (count: number): number =>
  Number.isFinite(count) ? clamp(Math.round(count), MIN_NOTE_GROUPS, MAX_NOTE_GROUPS) : DEFAULT_NOTE_GROUPS;

/** One Dataset has one "Group by meaning": asking again changes its number. */
export const noteGroupsQueryId = (datasetId: string): string => `note-groups:${datasetId}`;

/** The sinks a "Group by meaning" query placed. */
export const noteGroupSinks = (queries: readonly NamedQuery[], groupsQueryId: string): NamedQuery[] =>
  queries.filter((query) => query.parentId === groupsQueryId && query.producer.kind === "sink");

/** Whether the sinks standing were placed for the number the query holds now. */
export const hasSinksForCount = (query: NoteGroupsQuery, queries: readonly NamedQuery[]): boolean => {
  const sinks = noteGroupSinks(queries, query.id);
  return sinks.length > 0 && sinks.every((sink) => readDatasetAnchorSinkId(sink.id)?.groupCount === query.producer.count);
};

/** Whether both have the same number, notes and centers: a sink pulls by the groups its query holds. */
export const sameNoteGroups = (a: NoteGroupsProducer, b: NoteGroupsProducer): boolean =>
  a.count === b.count && JSON.stringify(a.groups) === JSON.stringify(b.groups);
