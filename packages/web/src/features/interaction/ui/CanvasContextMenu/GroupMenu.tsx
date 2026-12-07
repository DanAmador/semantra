import type { Vector3Like } from "three";

import { CanvasMenu } from "./CanvasMenu";
import { MenuHeader, MenuItem, MenuSeparator } from "./menuPrimitives";

import { useGraphStore } from "@/entities/brain/store";
import { groupHideCommand, isGroupTargetHidden } from "@/entities/query/command/groupEffects";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import {
  canMakePath,
  createPathFromParts,
  currentSelectionParts,
} from "@/features/interaction/lib/pathFromSelection";
import { selectGroup } from "@/features/interaction/lib/selectGroup";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useActiveSelectedIds } from "@/features/interaction/state/selectedIds";
import type { SelectionPart } from "@/features/interaction/state/selectionParts";
import type { TerritoryHoverGroup } from "@/features/scene/graph/view/Graph/Territories/territoryHoverStore";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";

interface GroupMenuProps {
  group: TerritoryHoverGroup;
  worldPosition: Vector3Like;
  screenPosition: { x: number; y: number };
  onClose: () => void;
}

/**
 * The menu for a Group, opened by a right-click inside its territory (#148 M1: it got the nearest
 * part's menu, with no way to act on the Group). Its actions are the legend's: frame
 * the Group, select its members, and hide it (its members, through a hide Query on a frozen
 * copy of the Group by). The paths come next: the
 * routes joining its members, and the path from what is selected to it. The canvas's own
 * actions follow, so a Scene covered in territories still reaches them.
 */
export const GroupMenu = ({ group, worldPosition, screenPosition, onClose }: GroupMenuProps) => {
  const brain = useGraphStore((state) => state.brain);
  const dispatchIntent = useInteractionHubStore((state) => state.dispatchIntent);
  const queries = useNamedQueryStore((state) => state.queries);
  const hidden = isGroupTargetHidden(queries, group);

  // The members still in the Scene: framing or selecting a hidden one does nothing useful.
  const shown = group.memberIds.filter((id) => {
    const attrs = brain.graph.hasNode(id) ? brain.graph.getNodeAttributes(id) : undefined;
    return attrs !== undefined && isEntityActive(attrs);
  });

  const frame = () => {
    dispatchIntent({ type: "cameraFocus", mode: "manual", target: { type: "nodes", ids: shown } });
    onClose();
  };

  const selected = useActiveSelectedIds();
  const allSelected = shown.length > 0 && shown.every((id) => selected.has(id));
  const groupPart: SelectionPart = {
    kind: "group",
    label: group.name,
    nodeIds: shown,
    groupingQueryId: group.groupingQueryId,
    groupId: group.groupId,
  };

  const selectMembers = () => {
    selectGroup(brain, group);
    onClose();
  };

  const addToSelection = () => {
    selectGroup(brain, group, { collect: true });
    onClose();
  };

  const pathsWithin = () => {
    createPathFromParts(brain, [groupPart]);
    onClose();
  };

  // From the selection's parts to this Group, as Shift-clicking it and pressing P would.
  const selectionParts = selected.size > 0 && !allSelected ? currentSelectionParts() : [];
  const pathFromSelection = () => {
    createPathFromParts(brain, [...selectionParts, groupPart]);
    onClose();
  };

  // The same command the palette's `hide <group>` and the legend's eye build (`groupEffects.ts`).
  const toggleHidden = () => {
    void runQueryCommand(groupHideCommand(group, !hidden));
    onClose();
  };

  const hideLabel = `${hidden ? "Show" : "Hide"} ${group.name}`;

  return (
    <>
      <MenuHeader>{`${group.name} · ${group.memberIds.length}`}</MenuHeader>
      <MenuSeparator />
      <MenuItem onClick={frame} disabled={shown.length === 0}>
        Frame the Group
      </MenuItem>
      <MenuItem onClick={selectMembers} disabled={shown.length === 0} hint="Click">
        {`Select its ${shown.length} members`}
      </MenuItem>
      {selected.size > 0 && !allSelected && shown.length > 0 && (
        <MenuItem onClick={addToSelection} hint="⇧ Click">
          Add it to the selection
        </MenuItem>
      )}
      <MenuItem onClick={toggleHidden}>{hideLabel}</MenuItem>
      <MenuSeparator />
      <MenuItem onClick={pathsWithin} disabled={shown.length < 2}>
        Paths joining its members
      </MenuItem>
      {selectionParts.length > 0 && canMakePath([...selectionParts, groupPart]) && (
        <MenuItem onClick={pathFromSelection}>Path from the selection to it</MenuItem>
      )}
      <MenuSeparator />
      <CanvasMenu worldPosition={worldPosition} screenPosition={screenPosition} onClose={onClose} />
    </>
  );
};
