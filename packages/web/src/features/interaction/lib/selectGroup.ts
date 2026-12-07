import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { getActiveSelectedIds } from "@/features/interaction/state/selectedIds";
import { selectNode } from "@/features/interaction/state/selectionActions";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";

/**
 * Selecting a Group: its members, all at once, as one part of the selection named for it, so a
 * path can run from one Group to the next (`pathFromSelection.ts`) and be watched as they move.
 * A click in a territory, on its name, on its legend row, or the Group menu's row do this.
 */

export interface SelectableGroup {
  name: string;
  memberIds: readonly string[];
  /** The Grouping line and Group id, when known: a path through the selection then follows the Group (#233). */
  groupingQueryId?: string;
  groupId?: string;
}

/** The members on screen now: a hidden one stays out of the selection. */
export const shownMemberIds = (brain: GraphologyBrain, memberIds: readonly string[]): string[] =>
  memberIds.filter((id) => {
    const attrs = brain.graph.hasNode(id) ? brain.graph.getNodeAttributes(id) : undefined;
    return attrs !== undefined && isEntityActive(attrs);
  });

/**
 * Select a Group's members, and return whether anything changed.
 * - Plain: they become the selection. When they are the selection already, nothing changes and
 *   it returns false, so a second click in the same territory lets go as a click elsewhere does.
 * - `collect` (Shift, Ctrl or ⌘): the Group is added as the next part, or taken back when all
 *   its members are selected already.
 */
export const selectGroup = (
  brain: GraphologyBrain,
  group: SelectableGroup,
  { collect = false }: { collect?: boolean } = {},
): boolean => {
  const shown = shownMemberIds(brain, group.memberIds);
  if (shown.length === 0) return false;
  const selected = getActiveSelectedIds();
  const allSelected = shown.every((id) => selected.has(id));
  const part = {
    kind: "group" as const,
    label: group.name,
    ...(group.groupingQueryId !== undefined && group.groupId !== undefined
      ? { groupingQueryId: group.groupingQueryId, groupId: group.groupId }
      : {}),
  };
  if (collect) {
    if (allSelected) selectNode(shown, "remove");
    else selectNode(shown, "add", part);
    return true;
  }
  if (allSelected && selected.size === shown.length) return false;
  selectNode(shown, "replace", part);
  return true;
};
