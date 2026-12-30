import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { all, byEdgeId, byId, derive, filter, pathThrough } from "@/entities/query/model/derivedQuery";
import type { Source } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { ActionBinding } from "@/entities/query/model/unifiedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useDirectedWalkStore } from "@/features/interaction/state/directedWalkStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { SELECTION_SINGLETON_ID } from "@/features/interaction/state/selectionLayerCommands";
import {
  collectActiveEdges,
  collectActiveNodes,
  useSelectionStore,
} from "@/features/interaction/state/selectionStore";
import {
  getActiveLocalizedTugs,
  SYSTEM_ATTRACT_TUG_QUERY_ID,
} from "@/features/scene/derivation/attractTugLowering";
import { edgeEndsOf } from "@/features/scene/derivation/fold/foldLinkHover";
import { foldPlanOf } from "@/features/scene/derivation/fold/foldPlanStore";
import {
  pathFocusSource,
  selectShownPaths,
  shownPathSource,
  walkReachLinksSource,
  type FocusWalk,
} from "@/features/scene/derivation/pathFocus";
import { useRecentResultGlowStore } from "@/features/scene/derivation/recentResultGlowStore";
import { resolveProducerTargets } from "@/features/scene/derivation/resolveProducerTargets";
import { getHost } from "@/shared/host/currentHost";
import { useHostActiveNoteStore } from "@/shared/store/hostActiveNoteStore";
import { useHostShownStore } from "@/shared/store/hostShownStore";
import { useLabelStore } from "@/shared/store/labelStore";
import { useViewportControlsStore } from "@/shared/store/viewportControlsStore";

/**
 * Transient system-query registry: the frame's query set is persisted queries
 * followed by these, in fixed order — each a first-class `system:*` query
 * (never serialized) that `getTransientQueries(brain)` makes enumerable for
 * `useDerivationSync` and the determinism audit.
 */

/**
 * The fold's hide (ticket semantra/supernodes/044): while a Group is folded, its hub stands for
 * it and its other members, which the derivation marked `foldedInto` the hub, hide, together with
 * the links a fold link replaces (`FoldPlan.covered`).
 */
export const SYSTEM_FOLD_HIDE_QUERY_ID = "system:fold-hide";
/**
 * The hubs' labels (ticket semantra/supernodes/045): while Groups are folded, each hub asks for a
 * label that reads its Group's name and member count. It is a long list on purpose (4,707 hubs at
 * the finest rung of a 33,000-node graph): the label budget draws the few that fit, the biggest
 * Groups first, and keeps them off the territory names and off each other.
 */
export const SYSTEM_FOLD_HUB_LABEL_QUERY_ID = "system:fold-hub-label";
export const SYSTEM_NEW_RESULT_QUERY_ID = "system:new-result";
export const SYSTEM_HOST_ACTIVE_NOTE_QUERY_ID = "system:host-active-note";
const SYSTEM_HOST_SHOWN_LABEL_QUERY_ID = "system:host-shown-label";
/** The one note whose links the plugin's pane shows: ringed. */
export const SYSTEM_HOST_SUBJECT_QUERY_ID = "system:host-subject";
/** Its links' names. The label budget ranks them (`labelRankInputs.ts`). */
export const SYSTEM_HOST_LINKS_LABEL_QUERY_ID = "system:host-links-label";
export const SYSTEM_HOVER_QUERY_ID = "system:hover";
export const SYSTEM_PREVIEW_QUERY_ID = "system:preview";
const SYSTEM_SELECTION_ACTIVE_QUERY_ID = "system:selection-active";
const SYSTEM_PATH_GESTURE_QUERY_ID = "system:path-gesture";
const SYSTEM_PATH_GESTURE_DIM_QUERY_ID = "system:path-gesture-dim";
/**
 * The path focus (#237): while a path Query is shown, everything off its route fades. It replaced
 * `path-active` and `path-active-dim`, which lit a found path from `pathStore`; a found path is a
 * path Query now, and its route lights itself (`isPath`).
 */
export const SYSTEM_PATH_FOCUS_QUERY_ID = "system:path-focus";
export const SYSTEM_HOVER_LABEL_QUERY_ID = "system:hover-label";
/** The arrow keys' walk: the picked choice's label, so the note Up goes to is named on the canvas. */
export const SYSTEM_WALK_LABEL_QUERY_ID = "system:walk-label";

/**
 * The walk (ticket semantra/obsidian-demo/153): with the rest hidden, the links off its trail and
 * reach hide (notes only fade, so nothing moves); its trail draws in the path look.
 */
export const SYSTEM_WALK_HIDE_QUERY_ID = "system:walk-hide";
export const SYSTEM_WALK_TRAIL_QUERY_ID = "system:walk-trail";
/** The links the walk can reach, highlighted, so each pulses from source to target. */
export const SYSTEM_WALK_REACH_QUERY_ID = "system:walk-reach";
/** The picked choice's link in the selected look, so the link Up takes stands out from the reach. */
export const SYSTEM_WALK_PICK_QUERY_ID = "system:walk-pick";

/** The walk's trail and reach, for the fade (`pathFocusSource`): none while no walk stands. */
const walkFocus = (): { walk?: FocusWalk } => {
  const walk = useDirectedWalkStore.getState().walk;
  return walk
    ? {
        walk: {
          anchor: walk.anchor,
          heading: walk.heading,
          depth: walk.depth,
          trailNodeIds: walk.trail.nodeIds,
          trailEdgeKeys: walk.trail.edgeKeys,
        },
      }
    : {};
};

/** The walk while it stands at a selected node, as the fade keeps it (`pathFocusSource`). */
const standingWalk = (): FocusWalk | null => {
  const { walk } = walkFocus();
  return walk && selectionParts().nodeIds.has(walk.anchor) ? walk : null;
};

/** A transient pipeline query over `source`, with its binding. */
const transientEntry = (
  id: string,
  source: Source,
  action: "hide" | "highlight" | "select",
  target: "edges",
): TransientQueryEntry => ({
  query: { id, handle: id, origin: "system", transient: true, producer: { kind: "pipeline", source, effectors: [] } },
  binding: { queryId: id, action, target, enabled: true, origin: "system", transient: true },
});
const SYSTEM_EDGE_HOVER_LABEL_QUERY_ID = "system:edge-hover-label";
export { SYSTEM_ATTRACT_TUG_QUERY_ID } from "@/features/scene/derivation/attractTugLowering";

export interface TransientQueryEntry {
  query: NamedQuery;
  binding: ActionBinding;
}

export type TransientQueryRole =
  | "fold-hide"
  | "fold-hub-label"
  | "new-result"
  | "host-active-note"
  | "path-focus"
  | "walk-hide"
  | "walk-trail"
  | "walk-reach"
  | "walk-pick"
  | "hover"
  | "preview"
  | "selection-active"
  | "path-gesture"
  | "path-gesture-dim"
  | "hover-label"
  | "host-subject"
  | "host-shown-label"
  | "host-links-label"
  | "walk-label"
  | "selection-label"
  | "edge-hover-label"
  | "attract-tug";

export interface TransientQuerySpec {
  id: string;
  role: TransientQueryRole;
  /** The entry for this tick, or `null` when the source is empty (inactive). */
  build: (brain: GraphologyBrain) => TransientQueryEntry | null;
}

/** Pure builder for the hover STYLE query — kept so the determinism oracle can reuse it. */
const getHoverQuery = (hoveredNodeIds: Set<string>): TransientQueryEntry => {
  const hoverDirection = useViewportControlsStore.getState().hoverHighlightDirection;
  const hoveredIds = Array.from(hoveredNodeIds);
  return {
    query: {
      id: SYSTEM_HOVER_QUERY_ID,
      handle: "hover",
      origin: "system",
      transient: true,
      producer: {
        kind: "pipeline",
        source: {
          kind: "or",
          sources: [
            { kind: "byId", ids: hoveredIds },
            {
              kind: "edgePattern",
              from: { kind: "byId", ids: hoveredIds },
              direction: hoverDirection,
            },
          ],
        },
        effectors: [],
      },
    },
    binding: {
      queryId: SYSTEM_HOVER_QUERY_ID,
      action: "hover",
      enabled: true,
      origin: "system",
      transient: true,
    },
  };
};

/** Pure builder for the preview STYLE query — kept so the determinism oracle can reuse it. */
const getPreviewQuery = (
  previewedNodeIds: Set<string>,
  previewedEdgeKeys: Set<string>
): TransientQueryEntry => {
  const sources: Source[] = [];
  if (previewedNodeIds.size > 0) {
    sources.push({ kind: "byId", ids: Array.from(previewedNodeIds) });
  }
  if (previewedEdgeKeys.size > 0) {
    sources.push({ kind: "byEdgeId", keys: Array.from(previewedEdgeKeys) });
  }

  const source: Source =
    sources.length === 0
      ? { kind: "byId", ids: [] }
      : sources.length === 1
      ? sources[0]
      : { kind: "or", sources };

  return {
    query: {
      id: SYSTEM_PREVIEW_QUERY_ID,
      handle: "preview",
      origin: "system",
      transient: true,
      producer: { kind: "pipeline", source, effectors: [] },
    },
    binding: {
      queryId: SYSTEM_PREVIEW_QUERY_ID,
      action: "preview",
      enabled: true,
      origin: "system",
      transient: true,
    },
  };
};

/**
 * The one selection query: source = durable selection stamp (singleton's
 * `byId` ids) union the ephemeral extras the store buffers. Two bindings hang
 * off it: `select` (→ `isActive`) and `label`.
 */
const selectionParts = (): { nodeIds: Set<string>; edgeKeys: Set<string> } => {
  const namedStore = useNamedQueryStore.getState();
  const singleton = namedStore.queries.find((q) => q.id === SELECTION_SINGLETON_ID);
  const nodeIds = new Set<string>(
    singleton?.producer.kind === "pipeline" && singleton.producer.source.kind === "byId"
      ? singleton.producer.source.ids
      : []
  );
  const sel = useSelectionStore.getState();
  for (const id of collectActiveNodes(sel)) nodeIds.add(id);
  return { nodeIds, edgeKeys: collectActiveEdges(sel) };
};

const getSelectionActiveQuery = (): NamedQuery | null => {
  const { nodeIds, edgeKeys } = selectionParts();
  if (nodeIds.size === 0 && edgeKeys.size === 0) return null;

  const sources: Source[] = [];
  if (nodeIds.size > 0) sources.push({ kind: "byId", ids: [...nodeIds] });
  if (edgeKeys.size > 0) sources.push({ kind: "byEdgeId", keys: [...edgeKeys] });
  const source: Source = sources.length === 1 ? sources[0] : { kind: "or", sources };

  return {
    id: SYSTEM_SELECTION_ACTIVE_QUERY_ID,
    handle: SYSTEM_SELECTION_ACTIVE_QUERY_ID,
    origin: "system",
    transient: true,
    producer: { kind: "pipeline", source, effectors: [] },
  };
};

const selectionActiveBinding = (action: "select" | "label"): ActionBinding => ({
  queryId: SYSTEM_SELECTION_ACTIVE_QUERY_ID,
  action,
  enabled: true,
  origin: "system",
  transient: true,
});

/**
 * The path-gesture "spotlight" nodes: the start node union the nodes hovered
 * while the gesture is live. These stay bright; everything else dims. Empty
 * until a gesture is active (`interactivePathStore.isActive` + a start node).
 */
const pathGestureSpotlight = (): string[] | null => {
  const { isActive, startNodeId } = useInteractivePathStore.getState();
  if (!isActive || !startNodeId) return null;
  const ids = new Set<string>([startNodeId]);
  for (const id of useHoverStore.getState().hoveredNodeIds) ids.add(id);
  return [...ids];
};

const pathGestureBinding = (
  queryId: string,
  action: "highlight" | "dim",
  target: "nodes" | "both"
): ActionBinding => ({
  queryId,
  action,
  target,
  enabled: true,
  origin: "system",
  transient: true,
});

/** A `label`-action transient entry over a fixed id set. */
const labelEntry = (id: string, ids: string[]): TransientQueryEntry => ({
  query: {
    id,
    handle: id,
    origin: "system",
    transient: true,
    producer: { kind: "pipeline", source: byId(ids), effectors: [] },
  },
  binding: {
    queryId: id,
    action: "label",
    enabled: true,
    origin: "system",
    transient: true,
  },
});

/** Endpoint node ids of the first hovered edge (matches EdgeLabelInjector's pick). */
const edgeHoverEndpoints = (brain: GraphologyBrain): string[] => {
  const keys = useHoverStore.getState().hoveredEdgeKeys;
  if (keys.size === 0) return [];
  return edgeEndsOf(brain, [...keys][0]) ?? [];
};

/**
 * What the path focus fades, or `null` when nothing fades: everything off the shown paths and the
 * selection (`pathFocusSource`). A selected node keeps its neighbourhood, or, with the arrow keys'
 * walk standing at it, only the walk's trail and reach.
 */
const pathFocusDimSource = (brain: GraphologyBrain): Source | null => {
  const routes = selectShownPaths(useNamedQueryStore.getState().queries)
    .filter((query) => (resolveProducerTargets(brain, query)?.nodes.size ?? 0) > 0)
    .map(shownPathSource);
  const { nodeIds, edgeKeys } = selectionParts();
  // Selecting a node fades the rest the way a path does (ticket semantra/quiet-scene/138): the
  // selection and its neighbours keep their colour, one fade for both. A drag alone fades nothing.
  if (routes.length === 0) {
    const { nodes, dragNodes } = useSelectionStore.getState();
    const picked = [...nodeIds].filter((id) => nodes.has(id) || !dragNodes.has(id));
    if (picked.length === 0) return null;
    nodeIds.clear();
    for (const id of picked) nodeIds.add(id);
  }
  return pathFocusSource(routes, { nodeIds: [...nodeIds], edgeKeys: [...edgeKeys], ...walkFocus() });
};

/**
 * The registry, in fixed layer order — persisted queries first, then these
 * entries. Style entries paint hovered/previewed; label entries bypass the
 * per-query label toggle and are gated by `showLabels` instead. Every label
 * entry here is therefore scoped to one gesture and a handful of nodes: a
 * result-sized label authority would label the whole graph behind the user's
 * back, which is what the per-query `T` toggle is for.
 */
const TRANSIENT_QUERY_REGISTRY: TransientQuerySpec[] = [
  {
    // The fold's hide: state the Grouping line asked for, so FIRST; it paints no gesture, only
    // `active`. The members hide behind their hub (the `foldedInto` mark the derivation wrote
    // from the same plan this reads), and so do the source links a fold link replaces.
    id: SYSTEM_FOLD_HIDE_QUERY_ID,
    role: "fold-hide",
    build: (brain) => {
      const plan = foldPlanOf(brain);
      if (plan.hubOf.size === 0) return null;
      return {
        query: {
          id: SYSTEM_FOLD_HIDE_QUERY_ID,
          handle: SYSTEM_FOLD_HIDE_QUERY_ID,
          origin: "system",
          transient: true,
          producer: {
            kind: "pipeline",
            source: {
              kind: "or",
              sources: [derive(all(), [filter("foldedInto", "!=", "")]), byEdgeId([...plan.covered])],
            },
            effectors: [],
          },
        },
        binding: {
          queryId: SYSTEM_FOLD_HIDE_QUERY_ID,
          action: "hide",
          target: "both",
          // In a host's pane a selection's dim would draw the members again, and their outline.
          final: getHost().preferredLayout === "thin",
          enabled: true,
          origin: "system",
          transient: true,
        },
      };
    },
  },
  {
    // Fresh-result glow: highlights the last run's landed node set for a few
    // seconds so a run is legible (2026-07-24 audit). Highlight only, no labels
    // — a run can land hundreds of nodes. FIRST in the cascade so every explicit
    // user gesture (hover, selection, path) paints over it.
    id: SYSTEM_NEW_RESULT_QUERY_ID,
    role: "new-result",
    build: () => {
      const ids = useRecentResultGlowStore.getState().nodeIds;
      if (ids.size === 0) return null;
      return {
        query: {
          id: SYSTEM_NEW_RESULT_QUERY_ID,
          handle: SYSTEM_NEW_RESULT_QUERY_ID,
          origin: "system",
          transient: true,
          producer: { kind: "pipeline", source: byId([...ids]), effectors: [] },
        },
        binding: {
          queryId: SYSTEM_NEW_RESULT_QUERY_ID,
          action: "highlight",
          target: "nodes",
          enabled: true,
          origin: "system",
          transient: true,
        },
      };
    },
  },
  {
    // The note open in the host's editor (Obsidian, plugin spec §9): highlighted, hiding nothing
    // (ticket 002). Right after the fresh-result glow: state the host asked for, which every gesture
    // (the path focus, hover, selection) paints over.
    id: SYSTEM_HOST_ACTIVE_NOTE_QUERY_ID,
    role: "host-active-note",
    build: () => {
      const id = useHostActiveNoteStore.getState().sceneId;
      if (!id) return null;
      return {
        query: {
          id: SYSTEM_HOST_ACTIVE_NOTE_QUERY_ID,
          handle: SYSTEM_HOST_ACTIVE_NOTE_QUERY_ID,
          origin: "system",
          transient: true,
          producer: { kind: "pipeline", source: byId([id]), effectors: [] },
        },
        binding: {
          queryId: SYSTEM_HOST_ACTIVE_NOTE_QUERY_ID,
          action: "highlight",
          target: "nodes",
          enabled: true,
          origin: "system",
          transient: true,
        },
      };
    },
  },
  {
    // What the plugin's pane was asked for (ticket 318): named on the canvas, whatever the label budget.
    id: SYSTEM_HOST_SHOWN_LABEL_QUERY_ID,
    role: "host-shown-label",
    build: () => {
      const ids = useHostShownStore.getState().nodeIds;
      return ids.length > 0 ? labelEntry(SYSTEM_HOST_SHOWN_LABEL_QUERY_ID, ids) : null;
    },
  },
  {
    // The one note whose links are shown wears the ring a path's stops wear (a path of one stop draws
    // no route), so the note the others hang on is found at once.
    id: SYSTEM_HOST_SUBJECT_QUERY_ID,
    role: "host-subject",
    build: (brain) => {
      const { subject } = useHostShownStore.getState();
      if (!subject || !brain.graph.hasNode(subject)) return null;
      return {
        query: {
          id: SYSTEM_HOST_SUBJECT_QUERY_ID,
          handle: SYSTEM_HOST_SUBJECT_QUERY_ID,
          origin: "system",
          transient: true,
          producer: { kind: "pipeline", source: pathThrough([[subject]]), effectors: [] },
        },
        binding: pathGestureBinding(SYSTEM_HOST_SUBJECT_QUERY_ID, "highlight", "nodes"),
      };
    },
  },
  {
    // One note and its links is small enough to read by name: every note asks for its own.
    id: SYSTEM_HOST_LINKS_LABEL_QUERY_ID,
    role: "host-links-label",
    build: (brain) => {
      const { subject } = useHostShownStore.getState();
      if (!subject || !useLabelStore.getState().showLabels) return null;
      const ids: string[] = [];
      brain.graph.forEachNode((id) => {
        if (id !== subject) ids.push(id);
      });
      return ids.length > 0 ? labelEntry(SYSTEM_HOST_LINKS_LABEL_QUERY_ID, ids) : null;
    },
  },
  {
    // The path focus: while a path is shown, everything off its route fades, nodes and links,
    // a stray link between two route nodes included (`not` takes the links off the routes too).
    // Here, right after the fresh-result glow and before hover, preview and selection: a shown
    // path is state the visitor asked for, and the gestures paint over it (their own flags
    // outrank a dim). The selection also lifts out of it with its links (`pathFocusSource`). A
    // path whose route is empty on the graph fades nothing, and a selected node alone fades the rest
    // (below) the same way. Its links fade by
    // `PATH_FOCUS_LINK_FADE`, not the full dimmed look (`BatchedEdgesMaterial`, `useEdgeFocus`).
    id: SYSTEM_PATH_FOCUS_QUERY_ID,
    role: "path-focus",
    build: (brain) => {
      const source = pathFocusDimSource(brain);
      if (!source) return null;
      return {
        query: {
          id: SYSTEM_PATH_FOCUS_QUERY_ID,
          handle: SYSTEM_PATH_FOCUS_QUERY_ID,
          origin: "system",
          transient: true,
          producer: { kind: "pipeline", source, effectors: [] },
        },
        binding: pathGestureBinding(SYSTEM_PATH_FOCUS_QUERY_ID, "dim", "both"),
      };
    },
  },
  {
    // The walk with the rest hidden: the links the fade fades (off the trail and the reach, and off
    // any shown path or other selected node) hide, over it; the notes stay faded, never hidden, so
    // the layout keeps its nodes.
    id: SYSTEM_WALK_HIDE_QUERY_ID,
    role: "walk-hide",
    build: (brain) => {
      if (!standingWalk() || !useDirectedWalkStore.getState().walk?.hideRest) return null;
      const source = pathFocusDimSource(brain);
      return source ? transientEntry(SYSTEM_WALK_HIDE_QUERY_ID, source, "hide", "edges") : null;
    },
  },
  {
    // The walk's trail in the path look (`isPath`: the signal colour, steady): a path through the
    // trail's nodes, one link between each two (`maxHops` 1), its links only.
    // ponytail: two notes joined by more than one link draw all of them as the trail, not only the
    // one taken (`routes: "all"`); the trail's own keys would need a path look of their own.
    id: SYSTEM_WALK_TRAIL_QUERY_ID,
    role: "walk-trail",
    build: () => {
      const walk = standingWalk();
      if (!walk || walk.trailEdgeKeys.length === 0) return null;
      const stops = walk.trailNodeIds.map((id) => [id]);
      return transientEntry(SYSTEM_WALK_TRAIL_QUERY_ID, pathThrough(stops, [], { maxHops: 1, routes: "all" }), "highlight", "edges");
    },
  },
  {
    // The links the walk can reach, out to its depth: highlighted, the pick's look, so the way the
    // walk can grow pulses in its direction. The trail's links keep the path look over it.
    id: SYSTEM_WALK_REACH_QUERY_ID,
    role: "walk-reach",
    build: () => {
      const walk = standingWalk();
      return walk ? transientEntry(SYSTEM_WALK_REACH_QUERY_ID, walkReachLinksSource(walk), "highlight", "edges") : null;
    },
  },
  {
    // The pick's link in the selected look (the signal colour itself, wider and opaque, where the
    // reach keeps a tint of its notes' colours), so the link Up takes reads apart from the reach.
    id: SYSTEM_WALK_PICK_QUERY_ID,
    role: "walk-pick",
    build: () => {
      const walk = useDirectedWalkStore.getState().walk;
      const pickedLink = walk && standingWalk() ? walk.choices.edgeKeys[walk.choices.pick] : undefined;
      return pickedLink ? transientEntry(SYSTEM_WALK_PICK_QUERY_ID, byEdgeId([pickedLink]), "select", "edges") : null;
    },
  },
  {
    id: SYSTEM_HOVER_QUERY_ID,
    role: "hover",
    build: () => {
      const hovered = useHoverStore.getState().hoveredNodeIds;
      return hovered.size > 0 ? getHoverQuery(hovered) : null;
    },
  },
  {
    id: SYSTEM_PREVIEW_QUERY_ID,
    role: "preview",
    build: () => {
      const preview = useOntologyPreviewStore.getState();
      return preview.previewedNodeIds.size > 0 || preview.previewedEdgeKeys.size > 0
        ? getPreviewQuery(preview.previewedNodeIds, preview.previewedEdgeKeys)
        : null;
    },
  },
  {
    id: SYSTEM_SELECTION_ACTIVE_QUERY_ID,
    role: "selection-active",
    build: () => {
      const query = getSelectionActiveQuery();
      return query ? { query, binding: selectionActiveBinding("select") } : null;
    },
  },
  {
    // Path-gesture spotlight: highlight the start/hovered nodes.
    id: SYSTEM_PATH_GESTURE_QUERY_ID,
    role: "path-gesture",
    build: () => {
      const spotlight = pathGestureSpotlight();
      if (!spotlight) return null;
      return {
        query: {
          id: SYSTEM_PATH_GESTURE_QUERY_ID,
          handle: SYSTEM_PATH_GESTURE_QUERY_ID,
          origin: "system",
          transient: true,
          producer: { kind: "pipeline", source: byId(spotlight), effectors: [] },
        },
        binding: pathGestureBinding(SYSTEM_PATH_GESTURE_QUERY_ID, "highlight", "nodes"),
      };
    },
  },
  {
    // Path-gesture dim: everything OUTSIDE the spotlight (complement) dims, so the
    // bright rubber-band overlay (`PathConnectionLine`) reads against a dim scene.
    // Incident edges dim via their endpoints (`resolveEdgeState`) — no store read.
    id: SYSTEM_PATH_GESTURE_DIM_QUERY_ID,
    role: "path-gesture-dim",
    build: () => {
      const spotlight = pathGestureSpotlight();
      if (!spotlight) return null;
      return {
        query: {
          id: SYSTEM_PATH_GESTURE_DIM_QUERY_ID,
          handle: SYSTEM_PATH_GESTURE_DIM_QUERY_ID,
          origin: "system",
          transient: true,
          producer: {
            kind: "pipeline",
            source: { kind: "not", source: byId(spotlight) },
            effectors: [],
          },
        },
        binding: pathGestureBinding(SYSTEM_PATH_GESTURE_DIM_QUERY_ID, "dim", "both"),
      };
    },
  },
  {
    id: SYSTEM_HOVER_LABEL_QUERY_ID,
    role: "hover-label",
    build: () => {
      if (!useLabelStore.getState().showLabels) return null;
      // Only the hovered node(s) get a label — not the edgePattern neighbors
      // the hover STYLE query highlights.
      const hovered = useHoverStore.getState().hoveredNodeIds;
      return hovered.size > 0
        ? labelEntry(SYSTEM_HOVER_LABEL_QUERY_ID, [...hovered])
        : null;
    },
  },
  {
    id: SYSTEM_WALK_LABEL_QUERY_ID,
    role: "walk-label",
    build: () => {
      if (!useLabelStore.getState().showLabels) return null;
      const walk = useDirectedWalkStore.getState().walk;
      const picked = walk?.choices.ids[walk.choices.pick];
      return picked ? labelEntry(SYSTEM_WALK_LABEL_QUERY_ID, [picked]) : null;
    },
  },
  {
    id: SYSTEM_SELECTION_ACTIVE_QUERY_ID,
    role: "selection-label",
    build: () => {
      // The label binding on the one selection query. Gated by `showLabels`
      // like the other incidental label authorities; `select` is not.
      if (!useLabelStore.getState().showLabels) return null;
      const query = getSelectionActiveQuery();
      return query ? { query, binding: selectionActiveBinding("label") } : null;
    },
  },
  {
    id: SYSTEM_FOLD_HUB_LABEL_QUERY_ID,
    role: "fold-hub-label",
    build: (brain) => {
      if (!useLabelStore.getState().showLabels) return null;
      const { hubs } = foldPlanOf(brain);
      return hubs.size > 0 ? labelEntry(SYSTEM_FOLD_HUB_LABEL_QUERY_ID, [...hubs.keys()]) : null;
    },
  },
  {
    id: SYSTEM_EDGE_HOVER_LABEL_QUERY_ID,
    role: "edge-hover-label",
    build: (brain) => {
      const labelStore = useLabelStore.getState();
      if (!labelStore.showLabels || !labelStore.showEdgeLabelsOnHover) return null;
      const endpoints = edgeHoverEndpoints(brain);
      return endpoints.length > 0
        ? labelEntry(SYSTEM_EDGE_HOVER_LABEL_QUERY_ID, endpoints)
        : null;
    },
  },
  {
    // Witnesses the collapse/expand tug in the enumerable query set; the force
    // flows through the co-located attractTugLowering overlay provider, scoped
    // to this query id so witness and force derive from the same active-tug set.
    id: SYSTEM_ATTRACT_TUG_QUERY_ID,
    role: "attract-tug",
    build: () => {
      const tugs = getActiveLocalizedTugs();
      if (tugs.length === 0) return null;
      const ids = new Set<string>();
      for (const tug of tugs) {
        ids.add(tug.targetNodeId);
        for (const nodeId of tug.nodeIds) ids.add(nodeId);
      }
      if (ids.size === 0) return null;
      return {
        query: {
          id: SYSTEM_ATTRACT_TUG_QUERY_ID,
          handle: SYSTEM_ATTRACT_TUG_QUERY_ID,
          origin: "system",
          transient: true,
          producer: { kind: "pipeline", source: byId([...ids]), effectors: [] },
        },
        binding: {
          queryId: SYSTEM_ATTRACT_TUG_QUERY_ID,
          action: "attract",
          target: "nodes",
          enabled: true,
          origin: "system",
          transient: true,
        },
      };
    },
  },
];

/** Active transient entries this tick, in fixed registry order. */
export const getTransientQueries = (brain: GraphologyBrain): TransientQueryEntry[] => {
  const entries: TransientQueryEntry[] = [];
  for (const spec of TRANSIENT_QUERY_REGISTRY) {
    const entry = spec.build(brain);
    if (entry) entries.push(entry);
  }
  return entries;
};
