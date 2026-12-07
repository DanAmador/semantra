import type { Blueprint, RelationCharacter } from "@semantra/core";

import type { LensInput } from "./lensModel";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";
import { liveNodePositionRef } from "@/features/interaction/lib/liveNodePositionRef";
import { projectWorldToClient } from "@/features/interaction/utils/screenRectSelection";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

/**
 * Reads what the Blueprint lens folds (#159) off the Scene: its nodes and links, each node's
 * Dataset, and each Dataset's relation meanings from its Blueprint. Read only; the lens never
 * writes back.
 */

/** A Dataset's relation meanings, from its Blueprint; none for a Dataset without one (a live one). */
const meaningsOf = (blueprint: Blueprint | undefined): Readonly<Record<string, RelationCharacter>> =>
  blueprint ? Object.fromEntries(blueprint.relations.map((relation) => [relation.name, relation.character])) : {};

/**
 * The Scene as the lens's input. A node's Dataset comes from the graph store's per-source index,
 * whose buckets are keyed `${sourceId}:${queryId}`, the way the drawer counts a Dataset's nodes
 * (`sceneCountsBySource`); a node's kind is its `type`, "" when it has none.
 */
export const lensSceneInput = (input: {
  brain: GraphologyBrain;
  sourceIndex: ReadonlyMap<string, ReadonlySet<string>>;
  rows: readonly DatasetRowModel[];
  blueprintOf: (datasetId: string) => Blueprint | undefined;
}): Pick<LensInput, "nodes" | "links" | "datasets"> => {
  const { graph } = input.brain;
  const datasetOfNode = new Map<string, string>();
  for (const row of input.rows) {
    for (const [key, bucket] of input.sourceIndex) {
      if (key !== row.sourceId && !key.startsWith(`${row.sourceId}:`)) continue;
      for (const nodeId of bucket) {
        if (!datasetOfNode.has(nodeId) && graph.hasNode(nodeId)) datasetOfNode.set(nodeId, row.sourceId);
      }
    }
  }

  const nodes: LensInput["nodes"][number][] = [];
  graph.forEachNode((id, attributes) => {
    const sourceId = datasetOfNode.get(id);
    if (sourceId !== undefined) nodes.push({ id, sourceId, kind: attributes.type ?? "" });
  });
  const links: LensInput["links"][number][] = [];
  graph.forEachEdge((key, attributes, source, target) => {
    if (datasetOfNode.has(source) && datasetOfNode.has(target)) {
      links.push({ source, target, relation: attributes.type ?? "", key });
    }
  });

  // A loaded Dataset with no nodes (a dropped RDF file of classes only, 161) is drawn from its
  // Blueprint: one stand-in node per kind, one stand-in link per kind pair of each relation.
  // ponytail: each kind then counts 1 and each pair 1; counts of a file of classes mean nothing.
  const peopled = new Set(datasetOfNode.values());
  for (const row of input.rows) {
    if (!row.loadEnabled || !row.datasetId || peopled.has(row.sourceId)) continue;
    const blueprint = input.blueprintOf(row.datasetId);
    if (!blueprint) continue;
    const standIn = (kind: string) => JSON.stringify(["blueprint", row.sourceId, kind]);
    for (const kind of blueprint.kinds) nodes.push({ id: standIn(kind.name), sourceId: row.sourceId, kind: kind.name });
    for (const relation of blueprint.relations) {
      for (const pair of relation.pairs) links.push({ source: standIn(pair.from), target: standIn(pair.to), relation: relation.name });
    }
  }

  return {
    nodes,
    links,
    datasets: input.rows.map((row) => ({
      sourceId: row.sourceId,
      name: row.name,
      tone: row.tone,
      meanings: meaningsOf(row.datasetId ? input.blueprintOf(row.datasetId) : undefined),
    })),
  };
};

/**
 * Where the Scene's nodes are on screen now, relative to `element` (the lens, which covers the
 * canvas): the live GPU positions through the scene camera, the projection marquee selection
 * uses. The Blueprint keeps their arrangement. Undefined when no camera or positions are mounted,
 * and nodes behind the camera are left out. Read once, not per frame.
 */
export const readScreenPositions = (
  nodeIds: Iterable<string>,
  element: HTMLElement,
): ReadonlyMap<string, { x: number; y: number }> | undefined => {
  const camera = useCameraControlsStore.getState().cameraControls?.camera;
  const positionOf = liveNodePositionRef.current;
  if (!camera || !positionOf) return undefined;
  const origin = element.getBoundingClientRect();
  const screen = new Map<string, { x: number; y: number }>();
  for (const id of nodeIds) {
    const world = positionOf(id);
    const client = world ? projectWorldToClient(camera, element, world) : null;
    if (client) screen.set(id, { x: client.x - origin.left, y: client.y - origin.top });
  }
  return screen.size > 0 ? screen : undefined;
};
