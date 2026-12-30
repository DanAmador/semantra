import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { groupingKeyOptions } from "@/entities/query/command/text/groupingGrammar";
import type { GroupingKey, GroupingKeyVocabulary } from "@/entities/query/model/grouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { isNoteGroupsQuery } from "@/entities/query/model/noteGroups";
import { activeNoteGroups } from "@/entities/query/model/oneGrouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { cancelNoteGroupsRequest, useNoteGroupsRequestStore } from "@/features/scene/query-explorer/noteGroupsRequest";
import { setLineEnabled } from "@/features/scene/query-explorer/registry/queryLineCommands";

/**
 * The toolbar's Group control (#151): edits the live Group by (`grouping:live`) over the same
 * seams the palette's commands use (`queryLineCommands`,
 * `groupingCommands`, `groupingLineEdit`), so every surface agrees (scene-chrome R21).
 * `GroupControl.tsx` is the only consumer.
 */

/**
 * The "Group by meaning" the Group button stands for: the one that is on, or the one the button
 * switched off last while nothing else groups the Scene. Null when it stands for the live Group by.
 */
export const meaningOnButton = (queries: readonly NamedQuery[], resumeId: string | null): NamedQuery | null => {
  const active = activeNoteGroups(queries);
  if (active) return active;
  const live = liveGroupingLine(queries);
  if (live && live.enabled !== false) return null;
  return queries.find((query) => query.id === resumeId && isNoteGroupsQuery(query)) ?? null;
};

/**
 * Turns the Scene's grouping off, or the last one back on: the live Group by, or the "Group by
 * meaning" that stood in its place. With neither yet, sets the live Group by on the first key
 * the vocabulary offers; a no-op when the vocabulary offers no key at all.
 */
export const toggleGrouping = (vocabulary: GroupingKeyVocabulary | null): void => {
  cancelNoteGroupsRequest();
  const { queries } = useNamedQueryStore.getState();
  const meaning = meaningOnButton(queries, useNoteGroupsRequestStore.getState().resumeId);
  if (meaning) {
    useNoteGroupsRequestStore.setState({ resumeId: meaning.id });
    setLineEnabled(meaning, meaning.enabled === false);
    return;
  }
  useNoteGroupsRequestStore.setState({ resumeId: null });
  const line = liveGroupingLine(queries);
  if (line) {
    setLineEnabled(line, line.enabled === false);
    return;
  }
  // The query lines are a key on any data, even none: a Grouping to switch on needs data to sort.
  const firstKey = groupingKeyOptions(vocabulary ?? undefined).find((key) => key.kind !== "queries");
  if (!firstKey) return;
  setLiveGrouping({ keys: [firstKey] });
};

/**
 * Starts the live Group by on `key`, for the Group menu's key list, which only shows while there
 * is no live line. Once there is one, its key words edit it (`groupingLineEdit.ts`).
 */
export const pickGroupingKey = (key: GroupingKey): void => {
  setLiveGrouping({ keys: [key] });
};
