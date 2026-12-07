import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { groupingKeyOptions } from "@/entities/query/command/text/groupingGrammar";
import type { GroupingKey, GroupingKeyVocabulary } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { setLineEnabled } from "@/features/scene/query-explorer/registry/queryLineCommands";

/**
 * The toolbar's Group control (#151): edits the live Group by (`grouping:live`) over the same
 * seams the palette's commands use (`queryLineCommands`,
 * `groupingCommands`, `groupingLineEdit`), so every surface agrees (scene-chrome R21).
 * `GroupControl.tsx` is the only consumer.
 */

/**
 * Turns the live Group by on or off. With none yet, sets it on the first key
 * the vocabulary offers; a no-op when the vocabulary offers no key at all.
 */
export const toggleGrouping = (vocabulary: GroupingKeyVocabulary | null): void => {
  const line = liveGroupingLine(useNamedQueryStore.getState().queries);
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
