import { canCollapseCommunities, canExpandCommunities, collapseCommunities, expandCommunities, layerFoldOf } from "./communityFold";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { foldWithGroup } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { isFoldEcho, markFoldClick } from "@/features/interaction/lib/foldEcho";
import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";
import { foldPlan } from "@/features/scene/derivation/fold/foldPlan";
import { foldSourceOf } from "@/features/scene/derivation/fold/foldSource";
import { foldHierarchyOf } from "@/features/scene/derivation/fold/foldSync";
import { getHost } from "@/shared/host/currentHost";

/**
 * The view actions Collapse and Expand on the Scene's Groups (ticket semantra/supernodes/046,
 * rulings on 042): every one is a `setFold` on the live Grouping line, so it is one undo step and
 * there is no second fold path. The keys (C, X), the Group menu's stepper, a click on a hub and a
 * double click on a territory's name or a legend row all end here. Each returns whether it changed the fold.
 */

const writeFold = (lineId: string, fold: ReturnType<typeof foldWithGroup>): Promise<unknown> =>
  runQueryCommand({ family: "grouping", kind: "setFold", id: lineId, fold });

const currentFold = () => {
  const { brain } = useGraphStore.getState();
  return { brain, fold: layerFoldOf(brain, useNamedQueryStore.getState().queries) };
};

/** C: every Group at the current layer folds into its hub, one layer up. False at the top, unless a Group is opened on its own. */
export const collapseAll = (): boolean => {
  const { fold } = currentFold();
  if (!fold || !canCollapseCommunities(fold)) return false;
  void collapseCommunities(fold);
  return true;
};

/** X: one layer opens, down toward every node. False when nothing is folded, unless a Group is shut on its own. */
export const expandOneLayer = (): boolean => {
  const { fold } = currentFold();
  if (!fold || !canExpandCommunities(fold)) return false;
  void expandCommunities(fold);
  return true;
};

/**
 * A click on a hub opens that one Group: its children show at the next finer layer, or its own
 * members when it is the finest. A hub is the node carrying the fold marks. False for any other node.
 */
export const expandHub = (brain: GraphologyBrain, clickedId: string): boolean => {
  const clicked = brain.graph.hasNode(clickedId) ? brain.graph.getNodeAttributes(clickedId) : undefined;
  // A member hidden behind a hub answers as its hub (a hidden member's selection lights it, 040).
  const nodeId = clicked?.foldedInto && brain.graph.hasNode(clicked.foldedInto) ? clicked.foldedInto : clickedId;
  const attrs = nodeId === clickedId ? clicked : brain.graph.getNodeAttributes(nodeId);
  const groupId = attrs?.foldGroupId;
  if (typeof groupId !== "string" || !((attrs?.foldMemberCount ?? 0) > 0)) return false;
  const line = liveGroupingLine(useNamedQueryStore.getState().queries);
  if (!line || line.enabled === false) return false;
  // A Group folded by the layer is opened by name; one folded by itself (shut) has only that to lift.
  const layer = line.producer.fold?.layer ?? 0;
  const mode = layer >= (attrs?.foldRung ?? Number.POSITIVE_INFINITY) ? "open" : "clear";
  void writeFold(line.id, foldWithGroup(line.producer.fold, groupId, mode));
  return true;
};

/** The live line's Group and how it is folded now, or null when `groupingQueryId` is not the live line or does not hold the Group. */
const groupOnLine = (groupingQueryId: string, groupId: string) => {
  const { brain } = useGraphStore.getState();
  const queries = useNamedQueryStore.getState().queries;
  const line = liveGroupingLine(queries);
  if (!line || line.id !== groupingQueryId || line.enabled === false) return null;
  const { keys, scope, fold } = line.producer;
  const { hierarchy } = foldHierarchyOf(brain, { keys, ...(scope ? { scope } : {}) }, queries);
  const group = hierarchy.groups.get(groupId);
  if (!group) return null;
  const shut = fold?.shut?.includes(groupId) ?? false;
  const byLayer = (fold?.layer ?? 0) >= hierarchy.rungOf(groupId) && !(fold?.open?.includes(groupId) ?? false);
  return { brain, line, fold, hierarchy, group, folded: shut || byLayer, byLayer };
};

/**
 * A double click on a territory's name or a legend row collapses that Group by itself (ticket
 * semantra/quiet-scene/136; a single click only selects and frames it). Returns the hub the Group
 * folds into, so the camera can frame it, or null when the line does not hold that Group as a
 * foldable one (a lone node, "other", a Group only the fold made), or it is folded already.
 */
export const collapseGroup = (groupingQueryId: string, groupId: string): string | null => {
  const at = groupOnLine(groupingQueryId, groupId);
  if (!at || at.folded) return null;
  const { brain, line, fold, hierarchy, group } = at;
  const next = foldWithGroup(fold, groupId, "shut");
  void writeFold(line.id, next);
  // ponytail: the hub as the plan picks it with nothing hidden by other Queries; if they hide it, the
  // camera frames a node that is gone and the fold still happens. Ceiling: one wrong frame.
  const plan = next ? foldPlan(foldSourceOf(brain), hierarchy, next) : undefined;
  const hub = plan ? [...plan.hubs.values()].find((candidate) => candidate.groupId === groupId)?.hub : undefined;
  return hub ?? group.members[0] ?? groupId;
};

/**
 * A double click on a folded Group's legend row expands it, as a click on its hub does: opened by
 * name inside a folded layer, or its own fold lifted. False when it is not folded or not the line's.
 */
export const expandGroup = (groupingQueryId: string, groupId: string): boolean => {
  const at = groupOnLine(groupingQueryId, groupId);
  if (!at || !at.folded) return false;
  void writeFold(at.line.id, foldWithGroup(at.fold, groupId, at.byLayer ? "open" : "clear"));
  return true;
};

/**
 * In a host's pane, where a folded member is not drawn: opens every folded Group holding one of
 * `nodeIds`, in one step, so a new path shows and names each note it runs through.
 */
export const openGroupsHolding = (nodeIds: Iterable<string>): void => {
  if (getHost().preferredLayout !== "thin") return;
  const { brain } = useGraphStore.getState();
  const queries = useNamedQueryStore.getState().queries;
  const line = liveGroupingLine(queries);
  const fold = line?.producer.fold;
  if (!line || line.enabled === false || !fold) return;
  const { keys, scope } = line.producer;
  const { hierarchy } = foldHierarchyOf(brain, { keys, ...(scope ? { scope } : {}) }, queries);
  let next: ReturnType<typeof foldWithGroup> = fold;
  for (const nodeId of nodeIds) {
    for (const groupId of hierarchy.chainOf(nodeId)) {
      const byLayer = fold.layer >= hierarchy.rungOf(groupId);
      const folded = next?.shut?.includes(groupId) || (byLayer && !next?.open?.includes(groupId));
      if (folded) next = foldWithGroup(next, groupId, byLayer ? "open" : "clear");
    }
  }
  if (next !== fold) void writeFold(line.id, next);
};

/**
 * Whether a click on a Group's name or legend row collects it: Shift, Ctrl or ⌘, or the armed
 * Select tool, which SelectionHandler also reads as a modifier. Such a click adds the Group as the
 * next part of the selection, and its double click folds nothing.
 */
export const clickCollects = (event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): boolean =>
  event.shiftKey || event.ctrlKey || event.metaKey || useSelectionToolStore.getState().tool === "select";

/** Marks a click that folded or opened a Group, so the rest of its double click does nothing. */
const marked = (took: boolean): boolean => {
  if (took) markFoldClick();
  return took;
};

/**
 * In a host's pane (Obsidian) a plain click on a Group's name or legend row collapses that Group or
 * expands it, and selects nothing. True when the click was that and there is no more to do; the second
 * click of a double click counts, so it does not undo the first. False elsewhere, and for a name the
 * line cannot fold: the click then selects, as in the web app.
 */
export const toggleGroupByClick = (groupingQueryId: string, groupId: string, clicks: number): boolean =>
  getHost().preferredLayout === "thin" &&
  (clicks > 1 ||
    isFoldEcho() ||
    marked(collapseGroup(groupingQueryId, groupId) !== null || expandGroup(groupingQueryId, groupId)));

/**
 * A collapsed Group's name in a host's pane is its hub's label, so a plain click on a hub or its name
 * opens the Group and selects nothing. False for any other click or node, which then selects as usual.
 */
export const expandHubByClick = (
  brain: GraphologyBrain,
  nodeId: string,
  modifiers: { shift: boolean; ctrl: boolean; meta: boolean },
): boolean =>
  getHost().preferredLayout === "thin" &&
  !clickCollects({ shiftKey: modifiers.shift, ctrlKey: modifiers.ctrl, metaKey: modifiers.meta }) &&
  marked(expandHub(brain, nodeId));
