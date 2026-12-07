import { Vector3, type Camera, type Vector3Like } from "three";

import { useGraphStore } from "@/entities/brain/store";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import {
  ARROW_KEY_DIRECTIONS,
  movePick,
  turnHeading,
  walkChoices,
  type ScreenPoint,
  type WalkChoices,
  type WalkEdge,
  type WalkHeading,
} from "@/features/interaction/lib/arrowWalk";
import { liveNodePositionRef } from "@/features/interaction/lib/liveNodePositionRef";
import {
  useDirectedWalkStore,
  WALK_DEPTH_MAX,
  WALK_DEPTH_MIN,
  type DirectedWalk,
} from "@/features/interaction/state/directedWalkStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getActiveSelectedIds } from "@/features/interaction/state/selectedIds";
import { selectNode } from "@/features/interaction/state/selectionActions";
import { reconcileParts, useSelectionPartsStore } from "@/features/interaction/state/selectionParts";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

/**
 * The arrow keys' live side (the directed walk, ticket semantra/obsidian-demo/152; the choices are
 * `arrowWalk.ts`'s): reads the links at the selected node and where the nodes sit on screen, keeps the
 * walk (its node, heading and pick) for the hint (`WalkHint`), and shows the pick through the preview
 * (`ontologyPreviewStore`, the query-witnessed shorthand a hovered query row uses), so nothing writes
 * to the brain. Up selects the pick with `selectNode`, the primitive a click uses. Up also adds the
 * step to the walk's trail; plus and minus change how far ahead it shows, and a key hides or fades
 * the rest (ticket semantra/obsidian-demo/153). The camera frames the whole walk, its trail and how
 * far it can reach (`frameWalk`), whenever that changes: on a start, a step, a turn, a new reach;
 * moving the pick leaves it still.
 */

export { useDirectedWalkStore, type DirectedWalk };

const setWalk = (walk: DirectedWalk | null): void => {
  useDirectedWalkStore.setState({ walk });
  const preview = useOntologyPreviewStore.getState();
  const pick = walk?.choices.pick ?? -1;
  if (!walk || pick < 0) preview.clearPreview();
  // The pick and its link take the previewed look, which pulses from source to target; the other
  // choices keep their own look while the rest fades (the walk focus, `systemQueries.ts`).
  else preview.setPreview([walk.choices.ids[pick]!], [walk.choices.edgeKeys[pick]!]);
};

// The walk ends when its node leaves the selection: a click elsewhere, Escape.
useSelectionStore.subscribe((state) => {
  const walk = useDirectedWalkStore.getState().walk;
  if (walk && !state.nodes.has(walk.anchor)) setWalk(null);
});

const ndcScratch = new Vector3();

/** World position -> NDC (`x`/`y` in `[-1, 1]` on screen); `null` behind the camera or past its clip volume. */
const projectToNdc = (camera: Camera, world: Vector3Like): ScreenPoint | null => {
  ndcScratch.set(world.x, world.y, world.z).project(camera);
  if (ndcScratch.z > 1 || ndcScratch.z < -1) return null;
  return { x: ndcScratch.x, y: ndcScratch.y };
};

/** Where a node sits on screen; null for every node while no camera or position reader is mounted. */
const screenOf = (id: string): ScreenPoint | null => {
  const camera = useCameraControlsStore.getState().cameraControls?.camera;
  const position = liveNodePositionRef.current?.(id);
  return camera && position ? projectToNdc(camera, position) : null;
};

// ponytail: a node folded into a Group hub walks its own links, not the hub's (the old screen walk
// went through `foldNeighbours`); folded members are hidden, so they are left out as choices.
/** The choices at `anchor` along `heading`: its shown links that way, to shown nodes. */
const choicesAt = (anchor: string, heading: WalkHeading, keep: string | null): WalkChoices => {
  const { graph } = useGraphStore.getState().brain;
  if (!graph.hasNode(anchor)) return { ids: [], edgeKeys: [], pick: -1 };
  const edges: WalkEdge[] = [];
  for (const key of heading === "forward" ? graph.outEdges(anchor) : graph.inEdges(anchor)) {
    const attrs = graph.getEdgeAttributes(key);
    if (!attrs || attrs.active === false) continue;
    const [source, target] = graph.extremities(key);
    if (!isEntityActive(graph.getNodeAttributes(source === anchor ? target : source))) continue;
    edges.push({ key, source, target, ...(attrs.type ? { relation: attrs.type } : {}) });
  }
  return walkChoices(anchor, heading, edges, screenOf, keep);
};

/**
 * The nodes the walk can reach from where it stands: along its heading (outgoing links forward,
 * incoming back) out to `depth` steps, over shown links to shown nodes, as the reach's fade keeps them.
 */
const reachOf = (walk: DirectedWalk): string[] => {
  const { graph } = useGraphStore.getState().brain;
  if (!graph.hasNode(walk.anchor)) return [];
  const seen = new Set([walk.anchor]);
  let ring = [walk.anchor];
  for (let step = 0; step < walk.depth && ring.length > 0; step += 1) {
    const next: string[] = [];
    for (const id of ring) {
      for (const key of walk.heading === "forward" ? graph.outEdges(id) : graph.inEdges(id)) {
        if (graph.getEdgeAttributes(key)?.active === false) continue;
        const [source, target] = graph.extremities(key);
        const other = source === id ? target : source;
        if (seen.has(other) || !isEntityActive(graph.getNodeAttributes(other))) continue;
        seen.add(other);
        next.push(other);
      }
    }
    ring = next;
  }
  return [...seen];
};

/** Frames the whole walk: its trail and everything it can reach from where it stands. */
const frameWalk = (walk: DirectedWalk): void => {
  const ids = [...new Set([...walk.trail.nodeIds, ...reachOf(walk)])];
  useInteractionHubStore.getState().dispatchIntent({ type: "cameraFocus", mode: "manual", target: { type: "nodes", ids, tight: true } });
};

/**
 * The walk at its node with its choices read. While the rest is hidden, the links along a new
 * heading or from a new node are hidden (`active: false`) until the fade moves there, so the walk
 * stands there first (the derivation runs on the walk store, synchronously) and reads them after.
 */
const standAt = (walk: Omit<DirectedWalk, "choices">, keep: string | null): DirectedWalk => {
  if (walk.hideRest) setWalk({ ...walk, choices: { ids: [], edgeKeys: [], pick: -1 } });
  return { ...walk, choices: choicesAt(walk.anchor, walk.heading, keep) };
};

/**
 * One arrow key of the walk, from the one selected node (with `extend`, Shift: from the node picked
 * last, and Up adds the pick to the selection instead of moving it). A node the walk is not at starts
 * a walk there, heading forward, with a fresh trail, and the key acts on it at once. Left and Right
 * move the pick, Down turns the heading, Up steps to the pick, adds the step to the trail and picks
 * again there, with the same heading.
 */
export const walkSelectionInDirection = (key: string, { extend = false }: { extend?: boolean } = {}): void => {
  const direction = ARROW_KEY_DIRECTIONS[key];
  if (!direction) return;

  const selected = getActiveSelectedIds();
  if (extend ? selected.size === 0 : selected.size !== 1) return;
  const anchor = extend
    ? reconcileParts(useSelectionPartsStore.getState().parts, selected).at(-1)?.nodeIds.at(-1)
    : (selected.values().next().value as string);
  if (!anchor) return;

  const was = useDirectedWalkStore.getState().walk;
  const here = was?.anchor === anchor ? was : null;
  // A walk restarted elsewhere (Shift, from another part) ends the old one first, its hide included.
  if (was && !here) setWalk(null);
  const heading = here?.heading ?? "forward";
  const trail = here?.trail ?? { nodeIds: [anchor], edgeKeys: [] };
  const depth = here?.depth ?? WALK_DEPTH_MIN;
  const hideRest = here?.hideRest ?? false;
  const choices = choicesAt(anchor, heading, here ? (here.choices.ids[here.choices.pick] ?? null) : null);

  if (direction === "left" || direction === "right") {
    const moved: DirectedWalk = { anchor, heading, trail, depth, hideRest, choices: { ...choices, pick: movePick(choices, direction === "right" ? 1 : -1) } };
    setWalk(moved);
    // A new walk frames itself; a pick moved along an old one leaves the camera still.
    if (!here) frameWalk(moved);
    return;
  }
  if (direction === "down") {
    const turned = standAt({ anchor, heading: turnHeading(heading), trail, depth, hideRest }, null);
    setWalk(turned);
    frameWalk(turned);
    return;
  }
  const next = choices.ids[choices.pick];
  if (!next) {
    const standing: DirectedWalk = { anchor, heading, trail, depth, hideRest, choices };
    setWalk(standing);
    if (!here) frameWalk(standing);
    return;
  }
  const stepped = {
    nodeIds: [...trail.nodeIds, next],
    edgeKeys: [...trail.edgeKeys, choices.edgeKeys[choices.pick]!],
  };
  selectNode(next, extend ? "add" : "replace");
  const arrived = standAt({ anchor: next, heading, trail: stepped, depth, hideRest }, null);
  setWalk(arrived);
  frameWalk(arrived);
};

/** Plus and minus: shows one step more (1) or less (-1) along the heading, within 1..5. Nothing without a walk. */
export const changeWalkDepth = (step: 1 | -1): void => {
  const walk = useDirectedWalkStore.getState().walk;
  if (!walk) return;
  const depth = Math.min(WALK_DEPTH_MAX, Math.max(WALK_DEPTH_MIN, walk.depth + step));
  if (depth === walk.depth) return;
  const grown = { ...walk, depth };
  setWalk(grown);
  frameWalk(grown);
};

/** The links off the walk hide, or fade again. Nothing without a walk. */
export const toggleWalkHideRest = (): void => {
  const walk = useDirectedWalkStore.getState().walk;
  if (walk) setWalk({ ...walk, hideRest: !walk.hideRest });
};
