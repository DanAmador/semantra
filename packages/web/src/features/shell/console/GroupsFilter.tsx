import { useMemo } from "react";

import { GROUPS_NEED_SWITCH_HINT, groupCountLabel } from "./consoleCopy";
import { GroupLegend } from "./GroupLegend";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { useLineGroupCount } from "./useLineGroupCount";

import { liveGroupingLine, type GroupingQuery } from "@/entities/query/command/groupingCommands";
import { groupingSpecKey } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { ActiveGroupings, GroupingResult } from "@/features/scene/derivation/groupings/activeGroupings";
import { useActiveGroupings } from "@/features/scene/derivation/groupings/useActiveGroupings";

/** The engine's result for a line, when that line holds a switch: the Outline's first. */
export const resultForLine = (line: GroupingQuery, active: ActiveGroupings): GroupingResult | undefined =>
  active.outline?.queryId === line.id ? active.outline : active.arrange?.queryId === line.id ? active.arrange : undefined;

/** The tab's Grouping: the live Group by while it is on, else none (the tab goes). */
export const useShownGroupingLine = (): GroupingQuery | undefined => {
  const queries = useNamedQueryStore((state) => state.queries);
  return useMemo(() => {
    const live = liveGroupingLine(queries);
    return live && live.enabled !== false ? live : undefined;
  }, [queries]);
};

/**
 * The Filters card's Groups tab (#129's legend, which the query bar held before): the Grouping's Group
 * count and the Groups themselves (`GroupLegend`, with its Show all / Hide all row). It hides and
 * shows; it changes nothing about the Grouping. The key words, Arrange, Outline and Colour nodes
 * are the toolbar Group menu's (scene-chrome R15, R27), over the same live line, so the two
 * always agree. Everything it changes goes through query commands.
 */
export const GroupsFilter = ({ line }: { line: GroupingQuery }) => {
  const phone = useIsPhone();
  const active = useActiveGroupings();
  const result = resultForLine(line, active);
  const count = useLineGroupCount(line, result);

  return (
    <div className="flex min-h-0 flex-col gap-2">
      {count === null ? null : (
        <div className="flex items-center justify-end px-0.5">
          <span data-testid="groups-count" className="whitespace-nowrap font-mono text-xs text-muted-foreground">
            {groupCountLabel(count)}
          </span>
        </div>
      )}
      {result ? (
        <GroupLegend
          // Remount per Grouping, so which trunks start open follows the keys.
          key={`${line.id}:${groupingSpecKey(line.producer)}`}
          line={line}
          result={result}
          variant={phone ? "phone" : "desktop"}
        />
      ) : (
        <p className="px-1 text-caption text-muted-foreground">{GROUPS_NEED_SWITCH_HINT}</p>
      )}
    </div>
  );
};
