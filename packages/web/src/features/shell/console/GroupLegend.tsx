import { ChevronDown, ChevronRight, Eye, EyeOff, Search } from "lucide-react";
import { useMemo, useState, type MouseEvent } from "react";

import { groupsShownLabel } from "./consoleCopy";
import { useGroupColors, useGroupColorStore } from "./groupColors";
import { GroupFromCondition } from "./GroupFromCondition";
import { clearPointedGroup, pointAtGroup } from "./groupPointer";
import { GroupRowMenu } from "./GroupRowMenu";
import { GroupSwatch } from "./GroupSwatch";
import { groupMembers, legendTree, legendView, trunkGroupIds, type LegendGroup } from "./legendRows";

import { useGraphStore } from "@/entities/brain/store";
import { groupHideCommand, isGroupHidden } from "@/entities/query/command/groupEffects";
import type { GroupingQuery } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { clickCollects, collapseGroup, expandGroup, toggleGroupByClick } from "@/features/interaction/lib/groupFold";
import { selectGroup, shownMemberIds } from "@/features/interaction/lib/selectGroup";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import type { GroupingResult } from "@/features/scene/derivation/groupings/activeGroupings";
import { FILTERS_COPY } from "@/features/scene/ui/filters/filtersCopy";
import { ROW_MAIN_ATTR } from "@/features/scene/ui/filters/RowMenu";
import { TabLookMenu } from "@/features/scene/ui/filters/TabLookMenu";
import { cn } from "@/shared/lib/utils";

/** Top-level rows before "Show N smaller groups", as in the prototype. */
const ROW_LIMIT = 12;
/** More Groups than this and the legend offers a filter. */
const FILTER_FROM = 16;
/** Where a row's card opens: just past the row's right edge. */
const CARD_GAP_PX = 8;

/**
 * The Grouping's Groups (#129), in the Filters card's Groups tab, as the prototype's A-style rows:
 * swatch, name, count, largest first, nested Groups indented under their parent. The tab's header
 * holds the count (`GroupsFilter.tsx`).
 *
 * - A row above the list shows how many Groups are shown and one button, Show all or Hide all
 *   (scene-chrome R17): one `setGroupsMembersEffect` write, one undo step. Hide all takes the
 *   top-level Groups (their hides cover the Groups under them); Show all clears every listed Group's.
 * - Pointing at a row points the territories layer at its Group (`groupPointer.ts`).
 * - A click frames the Group's members through the camera focus intent, the path Fit and the
 *   inspector's Focus use (`CameraFocusHandler`).
 * - The eye hides the Group's members, every Group alike (scene-chrome R16): a hide on a frozen
 *   copy of the Group by, through `groupHideCommand` (`groupEffects.ts`), so the Group stays
 *   hidden while the live Group by moves on.
 * - Swatches wear the colours the territories layer publishes (`groupColors.ts`), grey until then.
 *   A top-level Group's swatch (and a trunk's sub-Group's) opens a colour picker that writes the
 *   pick to the line (`setGroupColor`); nested Groups take a shade of theirs.
 * - A row's menu (`GroupRowMenu.tsx`: right-click, the context-menu key or Shift+F10, or the row's
 *   ⋯ button) holds the Group's Tools and colour, among them the territory-only hide, which
 *   strikes the row's name and dims its swatch (`hiddenTerritories` on the line). The row above
 *   the list has a ⋯ menu of its own for the territories' opacity (`TabLookMenu`, R19).
 * - A Grouping by query lines ends with "+ Group from a condition" (`GroupFromCondition.tsx`).
 */
export const GroupLegend = ({
  line,
  result,
  variant = "desktop",
}: {
  line: GroupingQuery;
  result: GroupingResult;
  variant?: "desktop" | "phone";
}) => {
  const tree = useMemo(() => legendTree(result), [result]);
  const members = useMemo(() => groupMembers(result), [result]);
  const topLevelCount = useMemo(() => tree.filter((row) => row.depth === 0).length, [tree]);
  // Trunks start open (the parent remounts this per spec, so the default follows the Grouping).
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => trunkGroupIds(tree));
  const [filter, setFilter] = useState("");
  const [showAll, setShowAll] = useState(false);
  const queries = useNamedQueryStore((state) => state.queries);
  const colors = useGroupColors(line.id);
  // The Groups that can take a colour: the families the territories layer published for this line.
  const families = useGroupColorStore((state) => (state.published?.groupingQueryId === line.id ? state.published.families : null));
  const familyIds = useMemo(() => (families ? new Set(families.map((family) => family.groupId)) : null), [families]);
  const given = line.producer.groupColors;
  const hiddenTerritories = useMemo(() => new Set(line.producer.hiddenTerritories ?? []), [line.producer.hiddenTerritories]);
  const view = legendView(tree, {
    expanded,
    filter,
    limit: showAll ? Number.POSITIVE_INFINITY : ROW_LIMIT,
  });
  const phone = variant === "phone";

  // Show all / Hide all (R17). A Group reads hidden when its own hide is on or a Group above it is
  // hidden (that hide takes its nodes too). Hide all hides the top-level Groups, whose hides take
  // every Group under them; Show all clears the hide of every listed Group, nested ones included.
  const topLevel = useMemo(() => tree.filter((row) => row.depth === 0), [tree]);
  const shownCount = useMemo(() => {
    const hiddenIds = new Set<string>();
    for (const row of tree) {
      if (isGroupHidden(queries, line.id, row.id) || (row.parentId !== null && hiddenIds.has(row.parentId))) hiddenIds.add(row.id);
    }
    return tree.length - hiddenIds.size;
  }, [tree, queries, line.id]);
  const allShown = shownCount === tree.length;
  const setAllHidden = (hide: boolean) => {
    void runQueryCommand({
      family: "grouping",
      kind: "setGroupsMembersEffect",
      id: line.id,
      groups: (hide ? topLevel : tree).map((row) => ({ id: row.id, name: row.name, memberIds: members.get(row.id) ?? [], on: hide })),
      effect: "hide",
    });
  };

  const toggleExpanded = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // A row's name selects its Group's members and frames them (quiet-scene/136); Shift, Ctrl, ⌘ or the
  // armed Select tool adds the Group as the next part of the selection instead, for a path to it. The
  // second click of a double click collapses the Group into its hub and frames the hub, or expands a
  // folded one; a single click folds nothing and does not wait to learn whether a second comes.
  // In a host's pane the single click is the fold toggle instead (`toggleGroupByClick`).
  const focusGroup = (row: LegendGroup, event: MouseEvent) => {
    const ids = members.get(row.id) ?? [];
    if (ids.length === 0) return;
    const collect = clickCollects(event);
    if (!collect && toggleGroupByClick(line.id, row.id, event.detail)) return;
    const brain = useGraphStore.getState().brain;
    selectGroup(brain, { name: row.name, memberIds: ids, groupingQueryId: line.id, groupId: row.id }, { collect });
    const twice = !collect && event.detail === 2;
    const hub = twice ? collapseGroup(line.id, row.id) : null;
    if (twice && !hub) expandGroup(line.id, row.id);
    // A folded Group frames what shows of it (its hub), not the members the fold hides.
    const shown = shownMemberIds(brain, ids);
    useInteractionHubStore.getState().dispatch(event.nativeEvent, {
      type: "cameraFocus",
      mode: "manual",
      target: hub ? { type: "node", id: hub } : { type: "nodes", ids: shown.length > 0 ? shown : [...ids] },
    });
  };

  const point = (row: LegendGroup, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    pointAtGroup({ groupingQueryId: line.id, groupId: row.id, clientX: rect.right + CARD_GAP_PX, clientY: rect.top });
  };

  return (
    // The rows scroll inside the Filters card, which grows up from its corner to a limit.
    <div className={cn("flex min-h-0 flex-col gap-1.5", phone && "px-0.5")}>
      <TabLookMenu
        part="territory"
        className="flex items-center gap-1 px-1.5 text-xs text-muted-foreground"
        trigger={
          tree.length > 0 ? (
            <>
              <span className="font-mono tabular-nums">{groupsShownLabel(shownCount, tree.length)}</span>
              <button
                type="button"
                onClick={() => setAllHidden(allShown)}
                className="ml-auto inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-caption font-medium transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {allShown ? <EyeOff aria-hidden className="h-3 w-3" /> : <Eye aria-hidden className="h-3 w-3" />}
                {allShown ? "Hide all" : "Show all"}
              </button>
            </>
          ) : (
            // No Groups to list yet: the row is only the territories' menu.
            <span className="ml-auto" />
          )
        }
      />
      {tree.length > FILTER_FROM ? (
        <label className="flex h-7 items-center gap-2 rounded-lg border border-border bg-card px-2.5">
          <Search aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={`Filter ${tree.length} groups`}
            aria-label="Filter the Groups"
            className="min-w-0 flex-1 border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
          />
        </label>
      ) : null}
      <ul
        aria-label="Groups"
        className="m-0 flex min-h-0 list-none flex-col overflow-y-auto overscroll-contain p-0"
      >
        {view.rows.map((row) => {
          const structural = row.character === "structural";
          const hidden = isGroupHidden(queries, line.id, row.id);
          // A pick shows at once; the published colour follows once the territories redraw.
          const own = colors ? given?.[row.id] : undefined;
          const swatch = own ?? colors?.get(row.id);
          const swatchKind = familyIds ? (familyIds.has(row.id) ? "family" : "shade") : undefined;
          const eyeLabel = `${hidden ? "Show" : "Hide"} ${row.name}`;
          const open = expanded.has(row.id) || filter.trim() !== "";
          const territoryHidden = hiddenTerritories.has(row.id);
          const struck = hidden || territoryHidden;
          return (
            <GroupRowMenu
              key={row.id}
              line={line}
              row={row}
              members={members.get(row.id) ?? []}
              membersOf={(groupId) => members.get(groupId) ?? []}
              topLevel={topLevel}
              hidden={hidden}
              territoryHidden={territoryHidden}
              colour={swatch}
              ownColour={own !== undefined}
              colourKind={swatchKind}
              rowProps={{
                "data-group-id": row.id,
                "data-group-name": row.name,
                "data-depth": row.depth,
                "data-territory-hidden": territoryHidden ? "" : undefined,
                onPointerEnter: (event) => point(row, event.currentTarget),
                onPointerLeave: () => clearPointedGroup(row.id),
              }}
              style={{ paddingLeft: `${6 + row.depth * 16}px` }}
              className={cn(
                "grid grid-cols-[14px_10px_minmax(0,1fr)_auto_26px_22px] [@media(pointer:coarse)]:grid-cols-[14px_10px_minmax(0,1fr)_auto_26px_36px] items-center gap-2 rounded-[7px] pr-1 hover:bg-primary/[0.06] focus-within:bg-primary/[0.06]",
                // 44px where a finger points: a phone's rows, and any coarse pointer's. In px,
                // not rem, so the swatch's 44px hit area fits the row at every root size.
                phone ? "min-h-[44px]" : "min-h-[30px] [@media(pointer:coarse)]:min-h-[44px]"
              )}
              trigger={
                <>
                  {row.childCount > 0 ? (
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`${open ? "Hide" : "Show"} the Groups in ${row.name}`}
                      onClick={() => toggleExpanded(row.id)}
                      className="flex h-3.5 w-3.5 items-center justify-center text-muted-foreground hover:text-primary"
                    >
                      {open ? <ChevronDown aria-hidden className="h-3 w-3" /> : <ChevronRight aria-hidden className="h-3 w-3" />}
                    </button>
                  ) : (
                    <span aria-hidden />
                  )}
                  <GroupSwatch
                    name={row.name}
                    colour={swatch}
                    kind={swatchKind}
                    edited={own !== undefined}
                    hidden={struck}
                    tall={phone}
                    onPick={(color) => {
                      void runQueryCommand({ family: "grouping", kind: "setGroupColor", id: line.id, groupId: row.id, color });
                    }}
                  />
                  <button
                    type="button"
                    {...{ [ROW_MAIN_ATTR]: "" }}
                    onClick={(event) => focusGroup(row, event)}
                    onFocus={(event) => point(row, event.currentTarget)}
                    onBlur={() => clearPointedGroup(row.id)}
                    title={territoryHidden ? FILTERS_COPY.territoryHiddenTitle : undefined}
                    className={cn(
                      "min-w-0 truncate text-left text-sm focus-visible:outline-none",
                      row.childCount > 0 && "font-semibold",
                      struck ? "text-muted-foreground line-through" : "text-foreground"
                    )}
                  >
                    {row.name}
                  </button>
                  <span
                    data-testid="legend-count"
                    className={cn("font-mono text-xs text-muted-foreground", hidden && "line-through")}
                  >
                    {row.count}
                  </span>
                  <button
                    type="button"
                    aria-pressed={hidden}
                    aria-label={eyeLabel}
                    // The same command the Group menu and the palette's `hide <group>` build. A hide
                    // whose Group is away (its Query line off, or a Louvain Group this graph does not
                    // find, #185) stays: it hides nothing until the Group is back, and dropping it
                    // would forget what the user hid.
                    onClick={() => {
                      const group = { groupingQueryId: line.id, groupId: row.id, name: row.name, memberIds: members.get(row.id) ?? [], structural };
                      void runQueryCommand(groupHideCommand(group, !hidden));
                    }}
                    className={cn(
                      "flex h-[26px] w-[26px] items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-primary/[0.08] hover:text-primary focus-visible:opacity-100",
                      hidden || phone ? "opacity-100" : "opacity-40 hover:opacity-100 [li:hover_&]:opacity-100"
                    )}
                  >
                    {hidden ? <EyeOff aria-hidden className="h-3.5 w-3.5" /> : <Eye aria-hidden className="h-3.5 w-3.5" />}
                  </button>
                </>
              }
            />
          );
        })}
        {view.rows.length === 0 ? (
          <li className="px-1.5 py-2 text-caption text-muted-foreground">
            {filter.trim()
              ? `No Group matches "${filter.trim()}".`
              : result.pending === "first"
                ? "Finding the Groups…"
                : (result.unavailable ?? "This Grouping has no Groups here yet.")}
          </li>
        ) : null}
      </ul>
      {view.moreCount > 0 || (showAll && topLevelCount > ROW_LIMIT) ? (
        <button
          type="button"
          onClick={() => setShowAll((current) => !current)}
          className="self-start justify-self-start px-1.5 py-1 text-caption font-medium text-muted-foreground hover:text-primary"
        >
          {showAll ? "Show fewer" : `Show ${view.moreCount} smaller ${view.moreCount === 1 ? "group" : "groups"}`}
        </button>
      ) : null}
      {line.producer.keys[0]?.kind === "queries" ? <GroupFromCondition variant={variant} result={result} /> : null}
    </div>
  );
};
