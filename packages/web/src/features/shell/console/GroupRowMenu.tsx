import type { CSSProperties, ReactNode } from "react";

import type { LegendGroup } from "./legendRows";

import { groupHideCommand, groupHighlightCommand, type GroupTarget } from "@/entities/query/command/groupEffects";
import type { GroupingQuery } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { TERRITORY_PALETTE } from "@/features/scene/graph/view/Graph/Territories/territoryColors";
import { ColourChoices } from "@/features/scene/ui/filters/ColourChoices";
import { FILTERS_COPY } from "@/features/scene/ui/filters/filtersCopy";
import { RowMenu, RowMenuActions, RowMenuHeading, RowMenuItem } from "@/features/scene/ui/filters/RowMenu";

/**
 * A Group row's menu (scene-chrome R18, CR3): what a Group's own Tools and the Visual Style Panel
 * gave it, in one place.
 * - Hide or Show its nodes: the eye's command (`groupHideCommand`), so the Group's hide is the same
 *   query whichever surface asks.
 * - Show only this Group: one `setGroupsMembersEffect` write that shows it and hides every other
 *   top-level Group (one undo step). Offered on a top-level row: a nested Group's parent decides
 *   whether it can be seen at all.
 * - Hide or Show its territory: the territory alone, with the nodes still there
 *   (`setTerritoryHidden`, on the line the legend lists, the live Group by).
 * - Highlight its nodes (`groupHighlightCommand`); Frame it, the camera only, no selection.
 * - Colour (`setGroupColor` on the line, so undo, a share link and a Block carry it) and its Reset.
 *   Only a top-level Group, which the territories layer publishes as a family, has a colour of its
 *   own; a nested one takes a shade of its parent's.
 */
export const GroupRowMenu = ({
  line,
  row,
  members,
  topLevel,
  membersOf,
  hidden,
  territoryHidden,
  colour,
  ownColour,
  colourKind,
  trigger,
  className,
  style,
  rowProps,
}: {
  line: GroupingQuery;
  row: LegendGroup;
  /** The Group's member node ids. */
  members: readonly string[];
  /** Every top-level row of the list, for Show only. */
  topLevel: readonly LegendGroup[];
  membersOf: (groupId: string) => readonly string[];
  hidden: boolean;
  territoryHidden: boolean;
  /** The colour shown now: the line's own pick, else the published one. */
  colour: string | undefined;
  /** The line holds a colour of its own for this Group. */
  ownColour: boolean;
  /** "family": it can take a colour. "shade": it takes its parent's. Absent: not published yet. */
  colourKind: "family" | "shade" | undefined;
  trigger: ReactNode;
  className?: string;
  style?: CSSProperties;
  rowProps?: React.ComponentProps<typeof RowMenu>["rowProps"];
}) => {
  const target: GroupTarget = {
    groupingQueryId: line.id,
    groupId: row.id,
    name: row.name,
    memberIds: members,
    structural: row.character === "structural",
  };
  const setColour = (color: string | null) => {
    void runQueryCommand({ family: "grouping", kind: "setGroupColor", id: line.id, groupId: row.id, color });
  };
  return (
    <RowMenu label={row.name} trigger={trigger} className={className} style={style} rowProps={rowProps}>
      <RowMenuHeading name={row.name} count={row.count} />
      <RowMenuActions>
        <RowMenuItem onSelect={() => void runQueryCommand(groupHideCommand(target, !hidden))}>
          {hidden ? FILTERS_COPY.showNodes : FILTERS_COPY.hideNodes}
        </RowMenuItem>
        {row.depth === 0 ? (
          <RowMenuItem
            onSelect={() =>
              void runQueryCommand({
                family: "grouping",
                kind: "setGroupsMembersEffect",
                id: line.id,
                groups: topLevel.map((other) => ({
                  id: other.id,
                  name: other.name,
                  memberIds: membersOf(other.id),
                  on: other.id !== row.id,
                })),
                effect: "hide",
              })
            }
          >
            {FILTERS_COPY.showOnlyGroup}
          </RowMenuItem>
        ) : null}
        <RowMenuItem
          onSelect={() =>
            void runQueryCommand({
              family: "grouping",
              kind: "setTerritoryHidden",
              id: line.id,
              groupId: row.id,
              hidden: !territoryHidden,
            })
          }
        >
          {territoryHidden ? FILTERS_COPY.showTerritory : FILTERS_COPY.hideTerritory}
        </RowMenuItem>
        <RowMenuItem disabled={members.length === 0} onSelect={() => void runQueryCommand(groupHighlightCommand(target))}>
          {FILTERS_COPY.highlightNodes}
        </RowMenuItem>
        <RowMenuItem
          disabled={members.length === 0}
          onSelect={(event) =>
            useInteractionHubStore.getState().dispatch(event.nativeEvent, {
              type: "cameraFocus",
              mode: "manual",
              target: { type: "nodes", ids: [...members] },
            })
          }
        >
          {FILTERS_COPY.frame}
        </RowMenuItem>
      </RowMenuActions>
      {colourKind === "family" ? (
        <ColourChoices
          label={row.name}
          colours={TERRITORY_PALETTE}
          color={colour}
          changed={ownColour}
          placeholder="Palette"
          commitDelayMs={150}
          onPick={setColour}
          onReset={() => setColour(null)}
        />
      ) : colourKind === "shade" ? (
        <p className="px-0.5 text-xs text-slate-500">{FILTERS_COPY.groupShade}</p>
      ) : null}
      {ownColour && colourKind === "family" ? (
        <RowMenuItem onSelect={() => setColour(null)}>{FILTERS_COPY.resetGroupColour}</RowMenuItem>
      ) : null}
    </RowMenu>
  );
};
