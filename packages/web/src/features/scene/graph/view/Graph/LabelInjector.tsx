import { useFrame } from "@react-three/fiber";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  createRef,
  type RefObject,
} from "react";
import { Matrix4, Vector3, type Camera, type Group } from "three";

import { DraggableLabel } from "./DraggableLabel";
import {
  chooseShownLabels,
  labelBoxAt,
  labelBudgetFor,
  labelRankDelay,
  type LabelCandidate,
  type LabelSpot,
  type Rect,
} from "./labelBudget";
import {
  dotBoxAt,
  easeLabelPlacement,
  placeLabels,
  type EasedLabel,
  type LabelPlacement,
  type LabelPlacementInput,
} from "./labelPlacement";
import { createLabelDepthSource, nodeDegree, nodeRoleLevel, pinnedLabelNodeIds } from "./labelRankInputs";
import { LABEL_ANCHOR_OFFSET, LABEL_FONT_SIZE, REFERENCE_WORLD_UNITS_PER_PX, labelZoomScale } from "./labelStyle";
import { worldUnitsPerScreenPixel } from "./screenScale";
import { viewsClose } from "./Territories/territoryNameAnchors";
import { getTerritoryNameBoxes, useTerritoryNameBoxesStore } from "./Territories/territoryNameBoxes";

import { useGraphStore, useHoverStore } from "@/entities/brain/store";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import { useStoreSubscriptions } from "@/shared/hooks/useStoreSubscriptions";
import { stringSetsEqual } from "@/shared/lib/stringSets";
import { foldPlanOf } from "@/features/scene/derivation/fold/foldPlanStore";
import { getHost } from "@/shared/host/currentHost";
import { useHostShownStore } from "@/shared/store/hostShownStore";
import { useLabelStore, type LabelEntry } from "@/shared/store/labelStore";

/** Target on-screen glyph height band (CSS px) for labels, regardless of camera distance. */
const LABEL_SCREEN_PX_MIN = 22;
const LABEL_SCREEN_PX_MAX = 30;
const LABEL_SCREEN_PX_TARGET = (LABEL_SCREEN_PX_MIN + LABEL_SCREEN_PX_MAX) / 2;

/** Spawn-in animation: fade + gentle scale pop when a label first appears. */
const SPAWN_DURATION_S = 0.25;
const SPAWN_SCALE_FROM = 0.8;
/**
 * How far, in its own heights, the name of a note beside the plugin's one shown note may sit from its
 * place over the dot, and how far once drawn, so it does not blink as the graph turns.
 */
const LINK_NAME_REACH = 1.2;
const LINK_NAME_KEEP = 1.6;
/** A wake-up timer fires this long after the ranking is due, so the frame it asks for finds it due. */
const WAKE_SLACK_MS = 20;
/** A drawn label this frame: its box at rest on screen, and what the placement step needs to move it. */
interface LabelFrame {
  box: Rect;
  onScreen: boolean;
  /** World units per CSS pixel at the pill's depth, to turn a slide on screen into one in the world. */
  pillUnitsPerPixel: number;
  spawnT: number;
  group: Group;
}
/** Ids placed this frame; anything else still holding a ref is stale and gets hidden. */
const tempPlacedSet = new Set<string>();

const PENDING: LabelSpot = { kind: "pending" };
const BEHIND: LabelSpot = { kind: "behind" };

const easeOutCubic = (x: number): number => 1 - Math.pow(1 - x, 3);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** The world scale that lands a label's glyph at the target screen height, `worldUnitsPerPixel` away. */
const labelWorldScale = (worldUnitsPerPixel: number): number =>
  (LABEL_SCREEN_PX_TARGET * worldUnitsPerPixel) / LABEL_FONT_SIZE;

/** Materials a label exposes on its inner group so the spawn fade can drive them. */
interface SpawnMaterial { opacity: number; userData: { baseOpacity?: number } }

/**
 * The camera and canvas the last frame used, for ranking between frames. It is the camera the
 * overlay draws with: `LabelOverlay` hands the root's camera to its portal (#179), so the one
 * that sizes a label (the frame loop below and `DraggableLabel`) is the one that shows it.
 */
interface LabelView { camera: Camera; width: number; height: number }

/**
 * Draws the labels `labelStore` holds, as many as the label budget picks (`labelBudget.ts`,
 * #112): pinned labels always, the rest ranked and kept off each other, picked again once the
 * camera rests. `labelStore` itself is never trimmed: the budget is a presentation filter over
 * what the derivation decided to label, so the determinism oracle still reads every label.
 * Each drawn label follows its node per frame at a uniform screen size, and is draggable,
 * clickable and selectable.
 */
export const LabelInjector = () => {
  const { projectionRef, nodeLookupRef, renderedEdgeTopologyVersionRef } = useGraphProjectionRuntime();
  const { nodeGpuPoolRef } = useGraphRenderRuntime();
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  const labelsMap = useLabelStore((state) => state.labels);
  // Every label the Queries ask for; the budget picks which of them are drawn.
  const candidates = useMemo(() => Array.from(labelsMap.values()), [labelsMap]);
  const candidatesRef = useRef(candidates);

  // The budget's last pick (mirrored in a ref for the next pick's hysteresis), and the labels it mounts.
  const [shownIds, setShownIds] = useState<ReadonlySet<string>>(() => new Set());
  const shownIdsRef = useRef(shownIds);
  const shownLabels = useMemo(
    () => candidates.filter((label) => shownIds.has(label.nodeId)),
    [candidates, shownIds],
  );
  const shownLabelsRef = useRef(shownLabels);
  useEffect(() => {
    shownLabelsRef.current = shownLabels;
    // A new pick mounts new label groups: draw a frame that places them.
    renderQueue.requestFrame("labels-shown");
  }, [shownLabels]);

  // Refs for label groups keyed by node id (for position updates)
  const labelRefs = useRef<Map<string, RefObject<Group>>>(new Map());
  const getLabelRef = useCallback((nodeId: string) => {
    let ref = labelRefs.current.get(nodeId);
    if (!ref) {
      ref = createRef<Group>();
      labelRefs.current.set(nodeId, ref);
    }
    return ref;
  }, []);

  // Spawn timestamps keyed by node id, seeded on first frame and pruned alongside the ref below.
  const spawnTimesRef = useRef<Map<string, number>>(new Map());

  // Prune refs when labels are no longer drawn; a label drawn again later fades in again.
  useEffect(() => {
    const activeIds = new Set(shownLabels.map((l) => l.nodeId));
    labelRefs.current.forEach((_, key) => {
      if (!activeIds.has(key)) {
        labelRefs.current.delete(key);
        spawnTimesRef.current.delete(key);
      }
    });
  }, [shownLabels]);

  // The render below reads the projection's node lookup, a ref, so a projection commit alone
  // never re-renders this component. Labels can land before their nodes do (re-enabling a
  // cached query respawns nodes and labels them in one tick, while the projection commits
  // on the next frame), so each projection commit, and each of this component's own commits,
  // re-checks what the last render mounted against the live lookup.
  const renderedRef = useRef<{ labels: LabelEntry[]; nodes: Map<string, SimulationNode> }>({
    labels: [],
    nodes: new Map(),
  });
  const checkedStructureVersionRef = useRef<number | null>(null);

  // Scratch vector reused every frame; avoids per-frame allocation in the useFrame loop.
  const scratchNodePosition = useRef(new Vector3()).current;

  // --- The label budget: when to pick again, and the pick itself. ---
  const [depthSource] = useState(createLabelDepthSource);
  const viewRef = useRef<LabelView | null>(null);
  /** The camera pose at its last real move: sub-pixel damping creep after it is still rest. */
  const restViewRef = useRef(new Matrix4());
  const restProjectionRef = useRef(new Matrix4());
  const cameraMovedAtRef = useRef(Number.NEGATIVE_INFINITY);
  const rankedAtRef = useRef(Number.NEGATIVE_INFINITY);
  // Pick at once (the labels, the pins or the canvas changed), once the camera rests, or on a
  // throttle while the layout moves under a still camera.
  const urgentRef = useRef(true);
  const cameraStaleRef = useRef(false);
  const layoutStaleRef = useRef(false);
  const positionsVersionRef = useRef<number | null>(null);
  const wakeTimerRef = useRef<number | null>(null);
  const wakeDueRef = useRef(Number.POSITIVE_INFINITY);
  const scratchSpot = useRef(new Vector3()).current;
  /** The members folded behind a hub at the last pick, in a host's pane; else null. */
  const foldedRef = useRef<ReadonlyMap<string, string> | null>(null);
  /** The ids the last pick pinned, for the frame loop to keep whole (`nudgeLabelBox`). */
  const pinnedRef = useRef<ReadonlySet<string>>(new Set());
  /** The way each pinned label last slid off a Group name, so it keeps its side (`nudgeLabelBox`). */
  const nudgeWayRef = useRef(new Map<string, number>());
  /** Each drawn label's box at rest this frame, and its eased place (`labelPlacement.ts`), reused frame to frame. */
  const labelFramesRef = useRef(new Map<string, LabelFrame>());
  const placementInputsRef = useRef<LabelPlacementInput[]>([]);
  const placementsRef = useRef(new Map<string, LabelPlacement>());
  const easedRef = useRef(new Map<string, EasedLabel>());

  /**
   * Where a label would sit on screen this frame, pending before its node has a position, and the
   * zoom at its node against the default camera pose (`REFERENCE_WORLD_UNITS_PER_PX`).
   */
  const spotOf = useCallback(
    (label: LabelEntry, view: LabelView, pool: NodeGpuPool): Pick<LabelCandidate, "spot" | "zoom"> => {
      const slot = pool.getSlot(label.nodeId);
      if (slot === undefined) return { spot: PENDING };
      const data = pool.positionData;
      const offset = slot * 4;
      scratchSpot.set(data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0);
      const { camera, width, height } = view;
      // The label's world size, as the frame loop and `DraggableLabel` set it.
      const nodeUnitsPerPixel = worldUnitsPerScreenPixel(camera, scratchSpot.distanceTo(camera.position), height);
      const worldScale = labelWorldScale(nodeUnitsPerPixel);
      // The pill's centre, where the frame loop below puts it, and its size on screen there.
      scratchSpot.y += LABEL_ANCHOR_OFFSET * worldScale;
      const pillUnitsPerPixel = worldUnitsPerScreenPixel(camera, scratchSpot.distanceTo(camera.position), height);
      scratchSpot.project(camera);
      if (!(Math.abs(scratchSpot.z) <= 1)) return { spot: BEHIND };
      return {
        spot: labelBoxAt(
          ((scratchSpot.x + 1) / 2) * width,
          ((1 - scratchSpot.y) / 2) * height,
          label.label,
          (worldScale * labelZoomScale(nodeUnitsPerPixel)) / pillUnitsPerPixel,
        ),
        zoom: REFERENCE_WORLD_UNITS_PER_PX / nodeUnitsPerPixel,
      };
    },
    [scratchSpot],
  );

  const rank = useCallback(
    (now: number) => {
      rankedAtRef.current = now;
      if (candidatesRef.current.length === 0) {
        if (shownIdsRef.current.size > 0) {
          shownIdsRef.current = new Set();
          setShownIds(shownIdsRef.current);
        }
        return;
      }
      const view = viewRef.current;
      const brain = useGraphStore.getState().brain;
      const pinned = pinnedLabelNodeIds(brain, useNamedQueryStore.getState().queries);
      pinnedRef.current = pinned;
      const depths = depthSource(projectionRef.current, brain);
      const pool = nodeGpuPoolRef.current;
      // In a host's pane a member folded behind its hub keeps no name on the map.
      const folded = getHost().preferredLayout === "thin" ? foldPlanOf(brain).hubOf : null;
      foldedRef.current = folded;
      const named = folded ? candidatesRef.current.filter((label) => !folded.has(label.nodeId)) : candidatesRef.current;
      const list: LabelCandidate[] = named.map((label) => ({
        id: label.nodeId,
        depth: depths?.get(label.nodeId) ?? null,
        degree: nodeDegree(brain, label.nodeId),
        pinned: pinned.has(label.nodeId),
        role: nodeRoleLevel(brain, label.nodeId),
        ...(view ? spotOf(label, view, pool) : { spot: PENDING }),
      }));
      const shown = chooseShownLabels(list, {
        width: view?.width ?? 0,
        height: view?.height ?? 0,
        budget: labelBudgetFor(view?.width ?? Number.POSITIVE_INFINITY),
        previous: shownIdsRef.current,
        // The Group names on the map: no unpinned label sits on one.
        obstacles: getTerritoryNameBoxes(),
      });
      if (stringSetsEqual(shown, shownIdsRef.current)) return;
      shownIdsRef.current = shown;
      setShownIds(shown);
    },
    [depthSource, nodeGpuPoolRef, projectionRef, spotOf],
  );

  /** One wake-up timer for the demand loop, moved earlier when the ranking is due sooner. */
  const wakeIn = useCallback((delay: number, now: number) => {
    const due = now + delay;
    if (wakeTimerRef.current !== null) {
      if (wakeDueRef.current <= due) return;
      window.clearTimeout(wakeTimerRef.current);
    }
    wakeDueRef.current = due;
    wakeTimerRef.current = window.setTimeout(() => {
      wakeTimerRef.current = null;
      wakeDueRef.current = Number.POSITIVE_INFINITY;
      renderQueue.requestFrame("labels-rest");
    }, delay + WAKE_SLACK_MS);
  }, []);
  useEffect(
    () => () => {
      if (wakeTimerRef.current !== null) window.clearTimeout(wakeTimerRef.current);
    },
    [],
  );

  // New labels are picked from at once; before the first frame there is no camera, so they are
  // picked by rank alone and picked again, on screen, on the first frame (`urgentRef` starts true).
  useLayoutEffect(() => {
    candidatesRef.current = candidates;
    rank(performance.now());
  }, [candidates, rank]);

  // What pins a label (hover, selection, a path, a query's label switch), or what a label must
  // keep off (the Group names' boxes), changed: pick again now.
  const pinsChanged = useCallback(() => {
    urgentRef.current = true;
    renderQueue.requestFrame("labels-pins");
  }, []);
  useStoreSubscriptions([
    () =>
      useHoverStore.subscribe((state, previous) => {
        if (state.hoveredNodeIds !== previous.hoveredNodeIds || state.hoveredEdgeKeys !== previous.hoveredEdgeKeys) {
          pinsChanged();
        }
      }),
    () => useSelectionStore.subscribe(pinsChanged),
    () =>
      useNamedQueryStore.subscribe((state, previous) => {
        if (state.queries !== previous.queries) pinsChanged();
      }),
    () => useTerritoryNameBoxesStore.subscribe(pinsChanged),
  ]);

  useFrame((state, delta) => {
    const { camera, size, clock } = state;
    const structureVersion = renderedEdgeTopologyVersionRef.current;
    if (structureVersion !== checkedStructureVersionRef.current) {
      checkedStructureVersionRef.current = structureVersion;
      const lookup = nodeLookupRef.current;
      const { labels, nodes } = renderedRef.current;
      if (labels.some((l) => lookup.get(l.nodeId) !== nodes.get(l.nodeId))) {
        rerender();
      }
    }

    const pool = nodeGpuPoolRef.current;
    const data = pool.positionData;
    const viewportHeightPx = size.height;
    const now = clock.elapsedTime;
    const spawnTimes = spawnTimesRef.current;

    // When to pick again: the first frame, a new camera or a resized canvas at once; a camera
    // move once it rests; a moving layout on a throttle. Never every frame.
    const wallNow = performance.now();
    const view = viewRef.current;
    if (view === null || view.camera !== camera || view.width !== size.width || view.height !== size.height) {
      viewRef.current = { camera, width: size.width, height: size.height };
      restViewRef.current.copy(camera.matrixWorldInverse);
      restProjectionRef.current.copy(camera.projectionMatrix);
      urgentRef.current = true;
    } else if (
      !viewsClose(camera.matrixWorldInverse.elements, restViewRef.current.elements) ||
      !viewsClose(camera.projectionMatrix.elements, restProjectionRef.current.elements)
    ) {
      restViewRef.current.copy(camera.matrixWorldInverse);
      restProjectionRef.current.copy(camera.projectionMatrix);
      cameraMovedAtRef.current = wallNow;
      cameraStaleRef.current = true;
    }
    const positionsVersion = pool.positionTexture.version;
    if (positionsVersion !== positionsVersionRef.current) {
      if (positionsVersionRef.current !== null) layoutStaleRef.current = true;
      positionsVersionRef.current = positionsVersion;
    }
    const delay = labelRankDelay({
      now: wallNow,
      urgent: urgentRef.current,
      cameraStale: cameraStaleRef.current,
      layoutStale: layoutStaleRef.current,
      cameraMovedAt: cameraMovedAtRef.current,
      rankedAt: rankedAtRef.current,
    });
    if (delay === 0) {
      urgentRef.current = false;
      cameraStaleRef.current = false;
      layoutStaleRef.current = false;
      rank(wallNow);
    } else if (delay !== null && candidatesRef.current.length > 0) {
      wakeIn(delay, wallNow);
    }

    // 1. Each drawn label at rest: over its node, at a uniform screen size, and its box on screen.
    tempPlacedSet.clear();
    const frames = labelFramesRef.current;
    const inputs = placementInputsRef.current;
    inputs.length = 0;
    const hovered = useHoverStore.getState().hoveredNodeIds;
    const selected = useSelectionStore.getState().nodes;
    const { subject } = useHostShownStore.getState();
    shownLabelsRef.current.forEach((item) => {
      const nodeId = item.nodeId;
      const index = pool.getSlot(nodeId);
      const group = labelRefs.current.get(nodeId)?.current;
      if (!group) return;
      tempPlacedSet.add(nodeId);

      // No live GPU slot means no position this frame; hide rather than draw at origin.
      if (index === undefined || foldedRef.current?.has(nodeId)) {
        group.visible = false;
        return;
      }

      const offset = index * 4;
      const x = data[offset] ?? 0;
      const y = data[offset + 1] ?? 0;
      const z = data[offset + 2] ?? 0;

      group.visible = true;

      // Solve for the world scale that lands the glyph in the target px band; the only
      // size input, so every label is the same on-screen size regardless of node/distance.
      scratchNodePosition.set(x, y, z);
      const dist = scratchNodePosition.distanceTo(camera.position);

      const worldUnitsPerPixel = worldUnitsPerScreenPixel(camera, dist, viewportHeightPx);
      const finalScale = labelWorldScale(worldUnitsPerPixel);

      // Spawn-in: seed on first frame this group is live, then fade + pop.
      let spawnTime = spawnTimes.get(nodeId);
      if (spawnTime === undefined) {
        spawnTime = now;
        spawnTimes.set(nodeId, now);
      }
      const spawnT = easeOutCubic(
        Math.min(Math.max((now - spawnTime) / SPAWN_DURATION_S, 0), 1),
      );

      // Spawn pop is a transient multiplier on top of the settled screen-space scale, lerping back to 1.
      group.scale.setScalar(finalScale);
      group.scale.multiplyScalar(lerp(SPAWN_SCALE_FROM, 1, spawnT));
      // Offset on Y so the label pill sits above the node anchor.
      group.position.set(x, y + LABEL_ANCHOR_OFFSET * finalScale, z);

      let frame = frames.get(nodeId);
      if (!frame) {
        frame = { box: { x0: 0, x1: 0, y0: 0, y1: 0 }, onScreen: false, pillUnitsPerPixel: 0, spawnT: 0, group };
        frames.set(nodeId, frame);
      }
      frame.group = group;
      frame.spawnT = spawnT;
      scratchSpot.copy(group.position).project(camera);
      frame.onScreen = Math.abs(scratchSpot.z) <= 1;
      if (!frame.onScreen) return;
      const inner = group.children[0];
      frame.pillUnitsPerPixel = worldUnitsPerScreenPixel(camera, group.position.distanceTo(camera.position), viewportHeightPx);
      const pxPerUnit = (finalScale * labelZoomScale(worldUnitsPerPixel)) / frame.pillUnitsPerPixel;
      const cx = ((scratchSpot.x + 1) / 2) * size.width;
      const cy = ((1 - scratchSpot.y) / 2) * size.height;
      const pillWidth = inner?.userData.pillWidth as number | undefined;
      const pillHeight = inner?.userData.pillHeight as number | undefined;
      const box = frame.box;
      if (pillWidth !== undefined && pillHeight !== undefined) {
        box.x0 = cx - (pillWidth * pxPerUnit) / 2;
        box.x1 = cx + (pillWidth * pxPerUnit) / 2;
        box.y0 = cy - (pillHeight * pxPerUnit) / 2;
        box.y1 = cy + (pillHeight * pxPerUnit) / 2;
      } else {
        // Not measured yet: the budget's estimate, which allocates, but only for this frame or two.
        const spot = labelBoxAt(cx, cy, item.label, pxPerUnit);
        if (spot.kind === "box") Object.assign(box, spot);
      }
      const pinned = pinnedRef.current.has(nodeId);
      inputs.push({
        id: nodeId,
        box,
        pinned,
        // A hovered node's label stays under the pointer; the selection's goes first.
        stayPut: pinned && hovered.has(nodeId) && !selected.has(nodeId),
        first: selected.has(nodeId) || nodeId === subject,
        ...(item.numbered ? { dot: dotBoxAt(scratchNodePosition.project(camera), size) } : {}),
        ...(subject !== null && nodeId !== subject && !item.numbered && !hovered.has(nodeId) && !selected.has(nodeId)
          ? { reach: (box.y1 - box.y0) * ((easedRef.current.get(nodeId)?.alpha ?? 0) > 0.5 ? LINK_NAME_KEEP : LINK_NAME_REACH) }
          : {}),
      });
    });

    // 2. Where each sits: pinned labels clear of the edge, the Group names and each other; a budget
    // label a pinned one lands on steps aside (`labelPlacement.ts`).
    const placements = placementsRef.current;
    const nudgeWays = nudgeWayRef.current;
    placeLabels(inputs, size.width, size.height, getTerritoryNameBoxes(), nudgeWays, placements);

    // 3. Each label eases toward its place, and fades out where it steps aside.
    let easing = false;
    const e = camera.matrixWorld.elements;
    for (const [nodeId, frame] of frames) {
      if (!tempPlacedSet.has(nodeId)) {
        frames.delete(nodeId);
        easedRef.current.delete(nodeId);
        nudgeWays.delete(nodeId);
        continue;
      }
      const { group } = frame;
      const target = frame.onScreen ? placements.get(nodeId) : undefined;
      let eased = easedRef.current.get(nodeId);
      if (target) {
        if (target.way !== 0) nudgeWays.set(nodeId, target.way);
        else nudgeWays.delete(nodeId);
        if (!eased) {
          // A label new on screen starts at its place: the spawn fade is its entrance.
          eased = { dx: target.dx, dy: target.dy, alpha: target.hidden ? 0 : 1 };
          easedRef.current.set(nodeId, eased);
        } else if (easeLabelPlacement(eased, target, delta)) {
          easing = true;
        }
        if (eased.dx !== 0 || eased.dy !== 0) {
          // Screen right and up, in world units at the pill's depth (a billboard faces the camera).
          const right = eased.dx * frame.pillUnitsPerPixel;
          const up = -eased.dy * frame.pillUnitsPerPixel;
          group.position.x += e[0] * right + e[4] * up;
          group.position.y += e[1] * right + e[5] * up;
          group.position.z += e[2] * right + e[6] * up;
        }
      }
      const alpha = eased?.alpha ?? 1;
      group.visible = group.visible && alpha > 0.001;

      // Fade the label's exposed materials together (settles to base opacity).
      const spawnMaterials = group.children[0]?.userData.spawnMaterials as
        | SpawnMaterial[]
        | undefined;
      if (spawnMaterials) {
        for (const material of spawnMaterials) {
          material.opacity = (material.userData.baseOpacity ?? 1) * frame.spawnT * alpha;
        }
      }
    }
    if (easing) renderQueue.requestFrame("labels-ease");
    // Labels the budget left out are never mounted; the only hidden ones here have no
    // position this frame (handled above) or are stale refs the prune effect hasn't dropped yet.
    for (const [id, ref] of labelRefs.current.entries()) {
      const group = ref.current;
      if (group && !tempPlacedSet.has(id)) group.visible = false;
    }
    tempPlacedSet.clear();
  });

  const renderedNodes = new Map<string, SimulationNode>();
  useLayoutEffect(() => {
    renderedRef.current = { labels: shownLabels, nodes: renderedNodes };
    checkedStructureVersionRef.current = null;
  });

  if (!shownLabels.length) {
    return null;
  }

  return (
    <>
      {shownLabels.map((label) => {
        const node = nodeLookupRef.current.get(label.nodeId);
        if (!node) {
          return null;
        }
        renderedNodes.set(label.nodeId, node);

        return (
          <group key={label.nodeId} ref={getLabelRef(label.nodeId)}>
            <DraggableLabel label={label} node={node} />
          </group>
        );
      })}
    </>
  );
};
