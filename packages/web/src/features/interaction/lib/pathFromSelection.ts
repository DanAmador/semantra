import { generateUUID } from "@semantra/core";
import { toast } from "sonner";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryHandleSet } from "@/entities/query/lib/queryHelpers";
import { byId, inGroup, pathThrough, type Source } from "@/entities/query/model/derivedQuery";
import { slugifyHandle, uniqueHandle } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { openGroupsHolding } from "@/features/interaction/lib/groupFold";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { getActiveSelectedIds } from "@/features/interaction/state/selectedIds";
import { selectNode } from "@/features/interaction/state/selectionActions";
import {
  reconcileParts,
  useSelectionPartsStore,
  type SelectionPart,
} from "@/features/interaction/state/selectionParts";
import { groupingVocabularyFor } from "@/features/scene/derivation/groupings/activeGroupings";
import { resolvePathRoute } from "@/features/scene/derivation/pathRoute";
import { getDisplayLabel } from "@/features/scene/panels/modules/NodeDetails/nodeIdDisplay";

/**
 * A path made from the selection: its parts, in the order they were collected, become the stops
 * of a path Query (`Source` kind `path`), so the route is a Query of its own. It is listed with
 * the other Queries, drawn in the path look, found again when the graph changes, and moves with
 * its nodes. Two parts give the routes from the first to the second (Group A to Group B); one
 * part of several nodes gives the routes between them (a Group's members joined).
 */

/** The selection's parts now, only the nodes on screen (hidden ones stay selected, #K1). */
export const currentSelectionParts = (): SelectionPart[] =>
  reconcileParts(useSelectionPartsStore.getState().parts, getActiveSelectedIds());

/** Whether a path can run through these parts: two or more, or one part of several nodes. */
export const canMakePath = (parts: readonly SelectionPart[]): boolean =>
  parts.length >= 2 || (parts.length === 1 && parts[0]!.nodeIds.length >= 2);

const nodeName = (brain: GraphologyBrain, id: string): string => {
  const attrs = brain.graph.hasNode(id) ? brain.graph.getNodeAttributes(id) : undefined;
  return getDisplayLabel((attrs ?? {}) as Record<string, unknown>, id);
};

/** A part as a path's name says it: the Group, the node, or how many nodes a box held. */
export const partName = (brain: GraphologyBrain, part: SelectionPart): string =>
  part.label ?? (part.nodeIds.length === 1 ? nodeName(brain, part.nodeIds[0]!) : `${part.nodeIds.length} nodes`);

/** What the path is called: "Frame → Wheel", or "Within Drivetrain" for one part. */
export const pathName = (brain: GraphologyBrain, parts: readonly SelectionPart[]): string =>
  parts.length === 1 ? `Within ${partName(brain, parts[0]!)}` : parts.map((part) => partName(brain, part)).join(" → ");

/** The relations a path does not walk: containment, so it does not cut through a parent (#148 H2). */
const containmentRelations = (brain: GraphologyBrain): string[] =>
  groupingVocabularyFor(brain)
    .relations.filter((entry) => entry.containment)
    .map((entry) => entry.relation);

/**
 * The stop a part makes: a Group that knows its Grouping line is an `inGroup` stop, which follows
 * the Group's members; a node or a box (and a Group that does not) is its nodes, frozen (#233).
 */
const partStop = (part: SelectionPart): Source =>
  part.kind === "group" && part.groupingQueryId !== undefined && part.groupId !== undefined
    ? inGroup(part.groupingQueryId, part.groupId)
    : byId(part.nodeIds);

/**
 * Make a path Query through `parts` and return its id, or null when they hold no path, or no
 * route joins them (a toast says which). Containment is left out of the route, unless only
 * containment joins the parts.
 */
export const createPathFromParts = (
  brain: GraphologyBrain,
  parts: readonly SelectionPart[],
): string | null => {
  if (!canMakePath(parts)) {
    toast("Select two things to find a path between them, or a Group to join its members");
    return null;
  }
  const stops = parts.map(partStop);
  const containment = containmentRelations(brain);
  const avoid =
    containment.length > 0 && resolvePathRoute(brain, pathThrough(stops, containment)).edges.size > 0 ? containment : [];

  const store = useNamedQueryStore.getState();
  const name = pathName(brain, parts);
  const id = `path:${generateUUID()}`;
  store.upsert({
    id,
    handle: uniqueHandle(`path_${slugifyHandle(name)}`, queryHandleSet(store.queries)),
    label: `Path: ${name}`,
    origin: "user",
    action: "highlight",
    target: "both",
    enabled: true,
    // A path names the nodes it runs through, as a fetched path does (#58).
    labelsEnabled: true,
    producer: { kind: "pipeline", source: pathThrough(stops, avoid), effectors: [] },
  });
  openGroupsHolding(resolvePathRoute(brain, pathThrough(stops, avoid)).nodes);
  return id;
};

/** Make a path Query through the current selection's parts (P, the menus, the toolbar). */
export const createPathFromSelection = (brain: GraphologyBrain): string | null =>
  createPathFromParts(brain, currentSelectionParts());

/** The waiting path's end is this node, clicked or typed: draw the path from its start to it. */
export const finishPathAt = (brain: GraphologyBrain, targetId: string): void => {
  const { startNodeId, deactivate } = useInteractivePathStore.getState();
  if (!startNodeId) return;
  selectNode(targetId, "add");
  createPathFromParts(brain, [
    { kind: "node", nodeIds: [startNodeId] },
    { kind: "node", nodeIds: [targetId] },
  ]);
  deactivate();
};

/** The waiting path's end is this Group, by a click on its ground or, in Obsidian, on its name. */
export const finishPathAtGroup = (
  brain: GraphologyBrain,
  group: { name: string; memberIds: readonly string[]; groupingQueryId?: string; groupId?: string },
): void => {
  const { startNodeId, deactivate } = useInteractivePathStore.getState();
  if (!startNodeId) return;
  createPathFromParts(brain, [
    { kind: "node", nodeIds: [startNodeId] },
    {
      kind: "group",
      label: group.name,
      nodeIds: [...group.memberIds],
      ...(group.groupingQueryId !== undefined && group.groupId !== undefined
        ? { groupingQueryId: group.groupingQueryId, groupId: group.groupId }
        : {}),
    },
  ]);
  deactivate();
};

/**
 * P, and the selection chip's Path button: a path Query through the selection's parts, or, for
 * one node, the gesture that waits for the path's other end (right-click → Find path from here).
 */
export const runPathFromSelection = (brain: GraphologyBrain): void => {
  const parts = currentSelectionParts();
  if (canMakePath(parts)) {
    createPathFromParts(brain, parts);
    return;
  }
  const [nodeId] = getActiveSelectedIds();
  if (nodeId) useInteractivePathStore.getState().activate(nodeId);
};
