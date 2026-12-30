import { noteGroupVectors } from "./noteGroupSinks";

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
 * before this returns. With no meaning stored to group by, it throws before it writes anything, as
 * switching the query on takes the Scene's other grouping off.
 */
export const groupByMeaning = async (datasetId: string, count: number = DEFAULT_NOTE_GROUPS): Promise<void> => {
  noteGroupVectors(datasetId);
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
