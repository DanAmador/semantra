import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { slugifyHandle, uniqueHandle } from "@/entities/query/model/namedQuery";
import {
  clampNoteGroupCount,
  DEFAULT_NOTE_GROUPS,
  isNoteGroupsQuery,
  NOTE_GROUPS_LABEL,
  noteGroupsQueryId,
  type NoteGroupsQuery,
} from "@/entities/query/model/noteGroups";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { editAndRerunNamedQuery, retryNamedQuery } from "@/features/scene/query-explorer/restoreScene";

/** Gives a "Group by meaning" query another number. A switched-off one keeps it for when it is switched on. */
export const setNoteGroupCount = (query: NoteGroupsQuery, count: number): Promise<void> =>
  editAndRerunNamedQuery({ ...query, producer: { ...query.producer, count: clampNoteGroupCount(count) } });

/**
 * "Group by meaning": say how many groups, and the Dataset's notes sort into that many sinks. A
 * Dataset has one such query; asking again changes its number and switches it on. The sinks are placed
 * before this returns; a failure (no meaning stored yet) is on the query's status, as for any run.
 */
export const groupByMeaning = (datasetId: string, count: number = DEFAULT_NOTE_GROUPS): Promise<void> => {
  const id = noteGroupsQueryId(datasetId);
  const store = useNamedQueryStore.getState();
  const existing = store.queries.find((query) => query.id === id);
  if (existing && isNoteGroupsQuery(existing) && existing.producer.count !== clampNoteGroupCount(count)) {
    return setNoteGroupCount({ ...existing, enabled: true }, count);
  }
  if (!existing) {
    store.upsert({
      id,
      handle: uniqueHandle(slugifyHandle(NOTE_GROUPS_LABEL), queryHandleSet(store.queries)),
      label: NOTE_GROUPS_LABEL,
      origin: "user",
      enabled: true,
      producer: { kind: "noteGroups", datasetId, count: clampNoteGroupCount(count) },
    });
  }
  return retryNamedQuery(id);
};
