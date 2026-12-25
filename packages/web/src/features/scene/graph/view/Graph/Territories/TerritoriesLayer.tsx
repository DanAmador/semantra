import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import { Color, Matrix4, Vector3, type Camera } from "three";

import { familyKey, regionKey, type TerritoryTarget } from "./outlineTerritories";
import { TerritoryField, territoryJfaSteps, type TerritoryFrameInput } from "./territoryField";
import { useTerritoryHoverStore } from "./territoryHoverStore";
import { seedsTerritory, TERRITORY_LINE_WIDTH_PX } from "./territoryLook";
import {
  buildTerritoryModel,
  foldedNameKeys,
  hiddenKeyOf,
  outlineKeyOf,
  pointedRegions,
  territoryCardFor,
  territoryCardForGroup,
  territoryGroupFor,
  territoryGroupColors,
  territoryNameEntries,
  type TerritoryModel,
} from "./territoryModel";
import {
  measureNameAnchors,
  nameCandidatesFor,
  projectNameAnchor,
  viewsClose,
  type NameView,
} from "./territoryNameAnchors";
import { clearTerritoryNameBoxes, publishTerritoryNameBoxes } from "./territoryNameBoxes";
import { TerritoryNameOverlay } from "./territoryNameOverlay";
import { placeTerritoryNames, territoryNameBox, type TerritoryNameEntry } from "./territoryNames";
import { maxSeedRadiusPx, pickTerritoryGroup, type TerritoryPickInput } from "./territoryPick";
import { selectOutlineGroupColors, selectOutlineHiddenTerritories, selectTerritoryReach } from "./territoryQuery";
import { TerritoryRecolorer, rememberedHueColors, snapshotForRecolor } from "./territoryRecolor";
import { setTerritoryFillScale } from "./territoryShaders";
import { estimateTypicalSpacing, screenFlooredSpacing } from "./territorySpacing";
import { useFoldedOutline } from "./useFoldedOutline";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import { activeSequenceOf, useSequenceStore } from "@/entities/query/store/sequenceStore";
import { clickCollects, collapseGroup, toggleGroupByClick } from "@/features/interaction/lib/groupFold";
import { isPathEndFieldUp } from "@/features/interaction/lib/pathEndWait";
import { finishPathAtGroup } from "@/features/interaction/lib/pathFromSelection";
import { getHost } from "@/shared/host/currentHost";
import { selectGroup } from "@/features/interaction/lib/selectGroup";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useRadialMenuStore } from "@/features/interaction/state/radialMenuStore";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import type { FoldPlan } from "@/features/scene/derivation/fold/foldPlan";
import { foldPlanOf } from "@/features/scene/derivation/fold/foldPlanStore";
import type { GroupingResult } from "@/features/scene/derivation/groupings/activeGroupings";
import { useActiveGroupings } from "@/features/scene/derivation/groupings/useActiveGroupings";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useGraphVisualStyleStore } from "@/features/scene/graph/style/graphVisualStyleStore";
import { clearEdgeGroups, publishEdgeFocus, publishEdgeGroups } from "@/features/scene/graph/view/Graph/Edges/edgeGroups";
import { hoveredNameBoxes } from "@/features/scene/graph/view/Graph/hoveredNameBoxes";
import { useCameraMoved, useCanvasPointerTracker } from "@/features/scene/graph/view/Graph/hoverPickingKit";
import { worldUnitsPerScreenPixel } from "@/features/scene/graph/view/Graph/screenScale";
import { currentStepGroup } from "@/features/scene/sequence/currentStepGroup";
import { clearGroupColors, publishGroupColors } from "@/features/shell/console/groupColors";
import { useGroupPointerStore, type PointedGroup } from "@/features/shell/console/groupPointer";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";
import { useSimulationConfigStore } from "@/shared/store";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

/** Topology bursts (a load landing) coalesce: groups rebuild at most this often. */
const MODEL_MIN_INTERVAL_MS = 500;
/**
 * A topology bump that added or removed nothing (a node's label enriched on
 * hover, say) rarely moves a group, so it waits a little longer.
 */
const ATTRIBUTE_REFRESH_MS = 1500;
/** How often the typical node spacing is re-measured while the layout moves. */
const SPACING_REFRESH_MS = 400;
/** Spacing used until there are two nodes to measure. */
const FALLBACK_SPACING = 40;
/** Hues are re-checked against the layout once it has been still this long. */
const LAYOUT_SETTLE_MS = 500;
/** ...or when the world reach drifts this far from the one they were last checked at. */
const RECOLOR_RADIUS_DRIFT = 0.15;
const FADE_IN_SECONDS = 0.25;
const HOVER_FADE_SECONDS = 0.12;
/** After an idle gap `delta` can be seconds; clamp it so fades still animate. */
const MAX_FRAME_DELTA = 1 / 30;
/** Name anchors (Group centroids) are re-measured at most this often while the layout moves. */
const NAME_ANCHOR_REFRESH_MS = 300;
/** The camera counts as at rest, and names are placed again, once it has been still this long. */
const NAME_REST_MS = 150;
/** A name's anchor spread gets this share of the territory reach (a lone node's territory has a size). */
const NAME_ANCHOR_PAD = 0.5;

const RENDER_REASON_FADE = "territories-fade";
const RENDER_REASON_HOVER = "territories-hover";

const IDENTITY = new Matrix4();
const NO_MARKS: ReadonlySet<number> = new Set();

/** The regions the links should follow: a legend row's marks, else the hovered territory, else its whole family. */
const focusedRegions = (
  model: TerritoryModel,
  group: number,
  family: number,
  marked: ReadonlySet<number> | null,
): ReadonlySet<number> | null => {
  if (marked) return marked;
  if (group !== -1) return new Set([group]);
  if (family !== -1) return new Set(model.territories.families[family]?.regions ?? []);
  return null;
};

const schedule = (callback: () => void, delayMs: number): (() => void) => {
  if (delayMs <= 0 && typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(callback, { timeout: 300 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(callback, Math.max(0, delayMs));
  return () => window.clearTimeout(id);
};

/**
 * Keeps the territory model (regions, families, family adjacency, degrees)
 * in step with the Outline Grouping's result, rebuilding it off the render
 * path: never during render, never per frame, at most every
 * {@link MODEL_MIN_INTERVAL_MS} (or {@link ATTRIBUTE_REFRESH_MS} when no node
 * or edge came or went). The result is a new object whenever the topology or
 * the outlining line changes; `check()` is cheap and runs every frame, and
 * only schedules work when it sees a new one. The last model keeps drawing
 * until the next is ready, so a switch never blinks.
 */
const useTerritoryModel = (
  brain: GraphologyBrain,
  outline: GroupingResult,
  hidden: readonly string[],
  colors: Readonly<Record<string, string>>
) => {
  const modelRef = useRef<TerritoryModel | null>(null);
  const outlineRef = useRef(outline);
  const hiddenRef = useRef(hidden);
  const colorsRef = useRef(colors);
  const serialRef = useRef(0);
  const cancelRef = useRef<(() => void) | null>(null);
  const pendingSlowRef = useRef(false);
  const pendingKeyRef = useRef("");
  const lastBuiltAtRef = useRef(0);

  useEffect(() => {
    modelRef.current = null;
    return () => {
      cancelRef.current?.();
      cancelRef.current = null;
    };
  }, [brain]);

  useEffect(() => {
    outlineRef.current = outline;
    hiddenRef.current = hidden;
    colorsRef.current = colors;
    renderQueue.requestFrame("territories-outline");
  }, [outline, hidden, colors]);

  const check = () => {
    const current = outlineRef.current;
    const model = modelRef.current;
    const hiddenKey = hiddenKeyOf(hiddenRef.current, colorsRef.current);
    if (model !== null && model.outline === current && model.hiddenKey === hiddenKey) return;
    // A Group's territory hidden or shown, or given a colour, counts as a switch: it redraws at once.
    const currentKey = `${outlineKeyOf(current)}\u0002${hiddenKey}`;
    // Another Grouping (a switch, or its keys changed): rebuild at once, never throttled.
    const switched = model === null || `${model.outlineKey}\u0002${model.hiddenKey}` !== currentKey;
    const sameShape = !switched && model.order === brain.graph.order && model.size === brain.graph.size;
    if (cancelRef.current) {
      // Keep the pending rebuild, unless the Grouping switched since, or it is a slow
      // (attribute-only) one and nodes or edges have since come or gone: then hurry it.
      const hurry = (switched && pendingKeyRef.current !== currentKey) || (pendingSlowRef.current && !sameShape);
      if (!hurry) return;
      cancelRef.current();
      cancelRef.current = null;
    }
    pendingSlowRef.current = sameShape;
    pendingKeyRef.current = currentKey;
    const interval = sameShape ? ATTRIBUTE_REFRESH_MS : MODEL_MIN_INTERVAL_MS;
    const wait = interval - (performance.now() - lastBuiltAtRef.current);
    cancelRef.current = schedule(() => {
      cancelRef.current = null;
      lastBuiltAtRef.current = performance.now();
      modelRef.current = buildTerritoryModel(brain, outlineRef.current, hiddenRef.current, colorsRef.current);
      serialRef.current += 1;
      renderQueue.requestFrame("territories-model");
    }, switched ? 0 : wait);
  };

  return { modelRef, serialRef, check };
};

interface TerritoriesRendererProps {
  reach: number;
  outline: GroupingResult;
  /** The Outline line's hidden territories (the legend's category eye). */
  hidden: readonly string[];
  /** The Outline line's Group colours (the Group row menu, #213). */
  groupColors: Readonly<Record<string, string>>;
}

/** The buffer the spacing measure lists active slots in: the one given while it holds `capacity` slots, else a larger one. */
const activeSlotsFor = (current: Int32Array, capacity: number): Int32Array =>
  current.length >= capacity ? current : new Int32Array(capacity);

const TerritoriesRenderer = ({ reach, outline, hidden, groupColors }: TerritoriesRendererProps) => {
  const gl = useThree((state) => state.gl);
  const size = useThree((state) => state.size);
  const dpr = useThree((state) => state.viewport.dpr);
  const brain = useGraphStore((state) => state.brain);
  const { nodeGpuPoolRef, meshRef, nodePositionVersionRef } = useGraphRenderRuntime();

  // The field is half-float; without a renderable half-float target there is nothing to draw.
  const [supported] = useState(
    () => gl.extensions.has("EXT_color_buffer_float") || gl.extensions.has("EXT_color_buffer_half_float"),
  );
  const [field] = useState(() => new TerritoryField(nodeGpuPoolRef.current.capacity));
  useEffect(() => () => field.dispose(), [field]);

  const { modelRef, serialRef, check: checkModel } = useTerritoryModel(brain, outline, hidden, groupColors);

  const dirtyRef = useRef(true);
  const contextLostRef = useRef(false);
  const lastSerialRef = useRef(-1);
  const lastSlotVersionRef = useRef(-1);
  const lastSlotCountRef = useRef(-1);
  /** The fold plan the slots were last written for: a new one changes which members are kept. */
  const lastFoldPlanRef = useRef<FoldPlan | null>(null);
  const lastPositionsVersionRef = useRef(-1);
  const lastRadiusRef = useRef(-1);
  const lastViewRef = useRef(new Matrix4());
  const lastProjectionRef = useRef(new Matrix4());
  const spacingRef = useRef<number | null>(null);
  const spacingMeasuredAtRef = useRef(-Infinity);
  /** Where the territories are, for how many world units a screen pixel spans there. */
  const centroidRef = useRef(new Vector3());
  const centroidMeasuredRef = useRef(false);
  const activeSlotsRef = useRef<Int32Array>(new Int32Array(nodeGpuPoolRef.current.capacity));
  /** The pool `generation` the field and the active-slots buffer were sized for (the pool grows). */
  const poolGenerationRef = useRef(nodeGpuPoolRef.current.generation);
  const opacityRef = useRef(0);
  const hoverGroupRef = useRef(-1);
  const hoverFamilyRef = useRef(-1);
  /** A legend row points at the regions marked in the palette (#129). */
  const hoverMarkedRef = useRef(false);
  // What the links were last pointed at, so a frame with the same hover publishes nothing.
  const focusRef = useRef<{
    model: TerritoryModel | null;
    group: number;
    family: number;
    marked: ReadonlySet<number> | null;
  }>({ model: null, group: -1, family: -1, marked: null });
  const shownHoverGroupRef = useRef(-1);
  const shownHoverFamilyRef = useRef(-1);
  const shownHoverMarkedRef = useRef(false);
  const hoverMixRef = useRef(0);
  const needsPickRef = useRef(false);
  const viewProjectionRef = useRef(new Matrix4());

  // Hues: stable per family key, re-checked on new groups, a reach change, a big
  // drift of the world reach, or once the layout settles; never every frame.
  // The re-check itself runs off the frame (`TerritoryRecolorer`); the frame
  // only snapshots its inputs and later applies the finished hue table.
  const hueByKeyRef = useRef(new Map<string, number>());
  const colorsRef = useRef<string[]>([]);
  const linearColorsRef = useRef<readonly Color[]>([]);
  const familiesRef = useRef<ArrayLike<number> | null>(null);
  /** The regions a legend row points at, marked in the palette; and the pointer they were found for. */
  const markedRef = useRef<ReadonlySet<number>>(NO_MARKS);
  const pointerKeyRef = useRef("");
  /** The ordered Timeline's current step Group (ticket 128), and the model and Group its marks were found for. */
  const stepGroupRef = useRef<string | null>(null);
  // The step lit now: its Group and the model serial it was found in (null: none lit). Two fields,
  // compared each frame, so a still step builds no string on the render loop.
  const stepLitGroupRef = useRef<string | null>(null);
  const stepLitSerialRef = useRef(-1);
  /** The colours last published for the legend (#129), and what they were built from. */
  const publishedRef = useRef<{ model: TerritoryModel | null; colors: string[]; map: ReadonlyMap<string, string> }>({
    model: null,
    colors: [],
    map: new Map(),
  });
  const colorsReadyRef = useRef(false);
  const fieldBuiltRef = useRef(false);
  const recolorRef = useRef({ serial: -1, reach: Number.NaN, radius: 0, at: -Infinity });
  const recolorSerialRef = useRef(-1);
  const [recolorer] = useState(
    () => new TerritoryRecolorer({ onResult: () => renderQueue.requestFrame("territories-recolor") }),
  );
  const lastMovedAtRef = useRef(-Infinity);
  const settleTimerRef = useRef<number | null>(null);

  // Names on the map (#124): a DOM layer placed on camera rest and topology change, moved with
  // the camera in between. The anchors (Group centroids) are measured on a throttle.
  const overlayRef = useRef<TerritoryNameOverlay | null>(null);
  const nameEntriesRef = useRef<TerritoryNameEntry[]>([]);
  const nameEntryByKeyRef = useRef(new Map<string, TerritoryNameEntry>());
  const namesSerialRef = useRef(-1);
  const nameAnchorsRef = useRef<{ regions: Float32Array; families: Float32Array; scene: Float32Array } | null>(null);
  const nameAnchorsAtRef = useRef(-Infinity);
  const nameAnchorsStaleRef = useRef(true);
  const namesDirtyRef = useRef(true);
  const shownNamesRef = useRef<ReadonlySet<string>>(new Set());
  const lastCameraMoveAtRef = useRef(-Infinity);
  /** The camera pose at its last real move: sub-pixel damping creep after it is still rest. */
  const restViewRef = useRef(new Matrix4());
  const restProjectionRef = useRef(new Matrix4());
  const namesRestTimerRef = useRef<number | null>(null);
  /** Scratch spot for names following the camera, so a moving frame allocates nothing. */
  const followSpotRef = useRef({ x: 0, y: 0, radius: 0 });
  const hotNameRef = useRef<string | null>(null);
  const nameHoverRef = useRef<TerritoryNameEntry | null>(null);
  const nameViewProjectionRef = useRef(new Matrix4());
  const nameViewRef = useRef<NameView>({
    viewProjection: nameViewProjectionRef.current.elements,
    projectionScaleY: 1,
    width: 1,
    height: 1,
  });

  // Scratch inputs, reused every frame so the hot path allocates nothing.
  const pickInputRef = useRef<TerritoryPickInput>({
    positions: nodeGpuPoolRef.current.positionData,
    slotGroups: field.slotGroups,
    slotKeeps: field.slotKeeps,
    slotCount: 0,
    viewProjection: viewProjectionRef.current.elements,
    projectionScaleY: 1,
    radius: 1,
    viewport: { width: 1, height: 1 },
    pointer: { x: 0, y: 0 },
  });
  const frameInputRef = useRef<TerritoryFrameInput>({
    positions: nodeGpuPoolRef.current.positionTexture,
    poolSize: nodeGpuPoolRef.current.textureSize,
    modelMatrix: IDENTITY,
    radius: 1,
    maxReachPx: 0,
    steps: [1, 1],
  });
  const stepsKeyRef = useRef("");
  const displayInputRef = useRef({
    hoverGroup: -1,
    hoverFamily: -1,
    hoverMarked: false,
    hoverMix: 0,
    lineWidthPx: 1,
    opacity: 0,
    nested: false,
  });

  useEffect(() => {
    field.setCanvasSize(size.width, size.height);
    dirtyRef.current = true;
    namesDirtyRef.current = true;
    renderQueue.requestFrame("territories-resize");
  }, [field, size.width, size.height]);

  useEffect(() => {
    dirtyRef.current = true;
    renderQueue.requestFrame("territories-reach");
  }, [reach]);

  // A lost context drops every GPU resource; three rebuilds them on restore, we just re-run the passes.
  useEffect(() => {
    const canvas = gl.domElement;
    const onLost = () => {
      contextLostRef.current = true;
    };
    const onRestored = () => {
      contextLostRef.current = false;
      lastSerialRef.current = -1;
      recolorRef.current.serial = -1;
      colorsRef.current = [];
      linearColorsRef.current = [];
      familiesRef.current = null;
      colorsReadyRef.current = false;
      dirtyRef.current = true;
      renderQueue.requestFrame("territories-restored");
    };
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    return () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
    };
  }, [gl]);

  const setHover = useTerritoryHoverStore((state) => state.setHover);
  const clearHover = () => {
    hoverGroupRef.current = -1;
    hoverFamilyRef.current = -1;
    hoverMarkedRef.current = false;
    if (useTerritoryHoverStore.getState().hover !== null) setHover(null);
  };

  // The pick runs in the frame loop; ask for a frame rather than rely on another feature keeping it awake.
  const { isOverRef, mousePosRef, originRef } = useCanvasPointerTracker({
    onOverChange: (over) => {
      if (!over && nameHoverRef.current === null) clearHover();
      needsPickRef.current = over;
      renderQueue.requestFrame("territories-pick");
    },
    onMove: () => {
      needsPickRef.current = true;
      renderQueue.requestFrame("territories-pick");
    },
  });
  const cameraMoved = useCameraMoved();

  useEffect(
    () => () => {
      renderQueue.setContinuous(RENDER_REASON_FADE, false);
      renderQueue.setContinuous(RENDER_REASON_HOVER, false);
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
      if (namesRestTimerRef.current !== null) window.clearTimeout(namesRestTimerRef.current);
      recolorer.cancel();
      useTerritoryHoverStore.getState().setHover(null);
      clearGroupColors();
      clearEdgeGroups();
    },
    [recolorer],
  );

  // The Timeline's current step lights its Group's regions (ticket 128): a new step asks for a frame.
  const stepGroup = useSequenceStore((state) => currentStepGroup(activeSequenceOf(state), state.currentBlockIndex, outline));
  useEffect(() => {
    stepGroupRef.current = stepGroup;
    renderQueue.requestFrame("territories-step");
  }, [stepGroup]);

  // A legend row pointing at a Group (#129) asks for a frame; the frame reads the pointer.
  useEffect(
    () =>
      useGroupPointerStore.subscribe((state, previous) => {
        if (state.pointed !== previous.pointed) renderQueue.requestFrame("territories-legend-pointer");
      }),
    [],
  );

  /** A region's colour, or a family's (its largest region wears the family hue). */
  const colorOf = (model: TerritoryModel, target: TerritoryTarget): string => {
    const region = target.kind === "region" ? target.index : model.territories.families[target.index]?.regions[0];
    return (region === undefined ? undefined : colorsRef.current[region]) ?? "#ffffff";
  };

  /** The name that stands for a region: its own, or its family's when the family name covers it. */
  const nameKeyForRegion = (model: TerritoryModel, region: number): string | null => {
    const entry = model.territories.regions[region];
    if (!entry) return null;
    if (nameEntryByKeyRef.current.has(entry.key)) return entry.key;
    return model.territories.families[entry.family]?.key ?? null;
  };

  /** The name on the map for a Group a legend row points at, if it has one. */
  const pointedNameKey = (groupId: string): string | null => {
    for (const key of [regionKey(groupId), familyKey(groupId)]) {
      if (nameEntryByKeyRef.current.has(key)) return key;
    }
    return null;
  };

  const setHotName = (key: string | null) => {
    if (hotNameRef.current === key) return;
    hotNameRef.current = key;
    overlayRef.current?.setHot(key);
    namesDirtyRef.current = true;
  };

  // The names' pointer handlers, kept current for the overlay's listeners.
  const nameHandlersRef = useRef({
    onHover: (_entry: TerritoryNameEntry | null, _element: HTMLElement | null) => {},
    onActivate: (_entry: TerritoryNameEntry, _event: MouseEvent) => {},
  });
  nameHandlersRef.current = {
    onHover: (entry, element) => {
      const model = modelRef.current;
      renderQueue.requestFrame("territories-name-hover");
      if (!entry || !element || !model) {
        const left = nameHoverRef.current;
        nameHoverRef.current = null;
        hoverGroupRef.current = -1;
        hoverFamilyRef.current = -1;
        hoverMarkedRef.current = false;
        if (left && useTerritoryHoverStore.getState().hover?.groupKey === left.key) setHover(null);
        needsPickRef.current = true;
        return;
      }
      nameHoverRef.current = entry;
      const card = territoryCardFor(brain, model, entry.target);
      if (!card) return;
      const rect = element.getBoundingClientRect();
      const group = territoryGroupFor(model, entry.target);
      setHover({
        groupKey: entry.key,
        color: colorOf(model, entry.target),
        card,
        named: true,
        ...(group ? { group } : {}),
        clientX: rect.left + rect.width / 2,
        clientY: rect.bottom,
      });
    },
    onActivate: (entry, event) => {
      const model = modelRef.current;
      if (!model) return;
      const { regions, families } = model.territories;
      const subject = entry.target.kind === "region" ? regions[entry.target.index] : families[entry.target.index];
      const ids = (subject?.memberIds ?? []).filter((id) => {
        const attrs = brain.graph.hasNode(id) ? brain.graph.getNodeAttributes(id) : undefined;
        return attrs !== undefined && isEntityActive(attrs);
      });
      if (ids.length === 0) return;
      // A name stands for its Group: clicking it selects the members (Shift, Ctrl or ⌘ adds
      // the Group as the next part of the selection, for a path to it) and frames them.
      const group = territoryGroupFor(model, entry.target);
      const known = group ? { groupingQueryId: group.groupingQueryId, groupId: group.groupId } : {};
      // While Obsidian's path waits for its end, a name is an end like its ground, and folds nothing.
      if (isPathEndFieldUp()) {
        finishPathAtGroup(brain, { name: group?.name ?? entry.text, memberIds: ids, ...known });
        return;
      }
      const collect = clickCollects(event);
      if (!collect && group && toggleGroupByClick(group.groupingQueryId, group.groupId, event.detail)) return;
      selectGroup(brain, { name: group?.name ?? entry.text, memberIds: ids, ...known }, { collect });
      // The second click of a double click collapses the Group into its hub and frames the hub
      // (quiet-scene/136: one click no longer folds, nor waits to learn whether a second comes).
      // Collecting folds nothing; neither does the background of a territory.
      const hub = !collect && group && event.detail === 2 ? collapseGroup(group.groupingQueryId, group.groupId) : null;
      useInteractionHubStore.getState().dispatch(event, {
        type: "cameraFocus",
        mode: "manual",
        target: hub ? { type: "node", id: hub } : { type: "nodes", ids },
      });
    },
  };

  useEffect(() => {
    const parent = gl.domElement.parentElement;
    if (!supported || !parent) return;
    const overlay = new TerritoryNameOverlay(parent, {
      onHover: (entry, element) => nameHandlersRef.current.onHover(entry, element),
      onActivate: (entry, event) => nameHandlersRef.current.onActivate(entry, event),
    });
    overlay.setVisible(false);
    overlayRef.current = overlay;
    namesSerialRef.current = -1;
    shownNamesRef.current = new Set();
    namesDirtyRef.current = true;
    return () => {
      overlay.dispose();
      overlayRef.current = null;
      nameHoverRef.current = null;
      clearTerritoryNameBoxes();
    };
  }, [gl, supported]);

  /** Upload the palette: the colours, each region's family, and the regions a legend row marks. */
  const uploadPalette = () => {
    if (!familiesRef.current) return;
    field.setGroupColors(linearColorsRef.current, familiesRef.current, markedRef.current);
  };

  /** Upload a colour table if it differs from the one on the GPU. */
  const applyColors = (colors: string[], families: ArrayLike<number>, linear?: readonly Color[]) => {
    const previous = colorsRef.current;
    const sameColors =
      colors.length === previous.length && colors.every((color, index) => color === previous[index]);
    if (sameColors && familiesRef.current === families) return;
    colorsRef.current = colors;
    linearColorsRef.current = linear ?? colors.map((hex) => new Color(hex));
    familiesRef.current = families;
    uploadPalette();
  };

  /** Publish the colours by Group id for the legend's swatches (#129), when they or the model changed. */
  const publishColors = (model: TerritoryModel) => {
    const published = publishedRef.current;
    if (published.model === model && published.colors === colorsRef.current) return;
    const map = territoryGroupColors(model, model.outline.groups, colorsRef.current, published.map);
    publishedRef.current = { model, colors: colorsRef.current, map };
    // The links wear the same colours, by region (`Edges/edgeGroups.ts`).
    publishEdgeGroups(model.territories.regionIndexByNode, colorsRef.current);
    publishGroupColors(
      model.outline.queryId,
      map,
      model.territories.families.map((family) => ({
        groupId: family.groupId,
        name: family.name,
        count: family.memberIds.length,
      }))
    );
  };

  /** Point the map at the Group a legend row names: light its regions, open its card there. */
  const applyPointer = (model: TerritoryModel, pointer: PointedGroup) => {
    hoverGroupRef.current = -1;
    hoverFamilyRef.current = -1;
    const key = `${serialRef.current}\u0000${pointer.groupId}\u0000${pointer.clientX}\u0000${pointer.clientY}`;
    if (key === pointerKeyRef.current) {
      hoverMarkedRef.current = markedRef.current.size > 0;
      return;
    }
    pointerKeyRef.current = key;
    const regions = pointedRegions(model, pointer.groupId);
    markedRef.current = regions;
    stepLitGroupRef.current = null;
    uploadPalette();
    hoverMarkedRef.current = regions.size > 0;
    const card = regions.size > 0 ? territoryCardForGroup(brain, model, pointer.groupId) : null;
    if (!card) {
      if (useTerritoryHoverStore.getState().hover?.groupKey.startsWith("p:")) setHover(null);
      return;
    }
    const first = Math.min(...regions);
    setHover({
      groupKey: `p:${pointer.groupId}`,
      color: publishedRef.current.map.get(pointer.groupId) ?? colorsRef.current[first] ?? "#ffffff",
      card,
      named: true,
      clientX: pointer.clientX,
      clientY: pointer.clientY,
    });
  };

  /** The legend let go: drop the highlight and its card. */
  const releasePointer = () => {
    if (pointerKeyRef.current === "") return;
    pointerKeyRef.current = "";
    hoverMarkedRef.current = false;
    if (useTerritoryHoverStore.getState().hover?.groupKey.startsWith("p:")) setHover(null);
  };

  /**
   * Light the current step's regions through the legend's marks (ticket 128, R125-7): no card,
   * no camera move. Found again only when the model or the step changes, so a still step costs nothing.
   */
  const applyStep = (model: TerritoryModel) => {
    const groupId = stepGroupRef.current;
    if (groupId === null) {
      if (stepLitGroupRef.current === null) return;
      stepLitGroupRef.current = null;
      hoverMarkedRef.current = false;
      return;
    }
    if (groupId !== stepLitGroupRef.current || serialRef.current !== stepLitSerialRef.current) {
      stepLitGroupRef.current = groupId;
      stepLitSerialRef.current = serialRef.current;
      markedRef.current = pointedRegions(model, groupId);
      uploadPalette();
    }
    hoverMarkedRef.current = markedRef.current.size > 0;
  };

  /** Ask for a recolour (graph links plus spatial contact) off the frame. On the frame: one snapshot copy. */
  const requestRecolor = (model: TerritoryModel, radius: number, slotCount: number) => {
    recolorSerialRef.current = serialRef.current;
    recolorer.request(
      snapshotForRecolor({
        positions: nodeGpuPoolRef.current.positionData,
        slotGroups: field.slotGroups,
        slotKeeps: field.slotKeeps,
        slotCount,
        radius,
        groupKeys: model.familyKeys,
        graphAdjacency: model.graphAdjacency,
        previousHueByKey: hueByKeyRef.current,
        unitOfGroup: model.unitOfRegion,
        shadeOfGroup: model.shadeOfRegion,
        fixedColorOfUnit: model.fixedColorOfUnit,
      }),
    );
  };

  /** Apply a finished recolour, if it was computed for the groups on screen now. */
  const applyRecolor = (model: TerritoryModel) => {
    const result = recolorer.take();
    if (!result || recolorSerialRef.current !== serialRef.current) return;
    for (const [key, hue] of result.hueByKey) hueByKeyRef.current.set(key, hue);
    applyColors(result.colors, model.unitOfRegion, result.linearColors);
    colorsReadyRef.current = true;
    publishColors(model);
  };

  /** The CPU hover pick: same metric as the shader, one pass over the nodes, only when something moved. */
  const pick = (camera: Camera, radius: number) => {
    const pool = nodeGpuPoolRef.current;
    const model = modelRef.current;
    if (!model) {
      clearHover();
      return;
    }
    const origin = originRef.current;
    const pointer = mousePosRef.current;
    viewProjectionRef.current
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(meshRef.current?.matrixWorld ?? IDENTITY);
    const input = pickInputRef.current;
    input.positions = pool.positionData;
    input.slotGroups = field.slotGroups;
    input.slotKeeps = field.slotKeeps;
    input.slotCount = pool.getHighWaterMark();
    input.viewProjection = viewProjectionRef.current.elements;
    input.projectionScaleY = camera.projectionMatrix.elements[5]!;
    input.radius = radius;
    input.viewport.width = size.width;
    input.viewport.height = size.height;
    input.pointer.x = pointer.x - origin.left;
    input.pointer.y = pointer.y - origin.top;
    const hit = pickTerritoryGroup(input);
    const region = hit ? model.territories.regions[hit.group] : undefined;
    if (!hit || !region) {
      clearHover();
      return;
    }

    const previous = useTerritoryHoverStore.getState().hover;
    const sameGroup = previous !== null && previous.groupKey === region.key && hoverGroupRef.current === hit.group;
    const color = colorsRef.current[hit.group] ?? "#ffffff";
    hoverGroupRef.current = hit.group;
    hoverFamilyRef.current = -1;
    hoverMarkedRef.current = false;
    // Nothing new to show: skip the store write, so the card does not re-render every frame while the layout moves.
    if (sameGroup && previous.clientX === pointer.x && previous.clientY === pointer.y && previous.color === color) {
      return;
    }
    const card = sameGroup ? previous.card : territoryCardFor(brain, model, { kind: "region", index: hit.group });
    if (!card) {
      clearHover();
      return;
    }
    const group = territoryGroupFor(model, { kind: "region", index: hit.group });
    setHover({ groupKey: region.key, color, card, ...(group ? { group } : {}), clientX: pointer.x, clientY: pointer.y });
  };

  /**
   * The names: re-measure anchors on a throttle, place on camera rest (and when the model, the
   * layout or the hover changed), and in between move the shown names with the camera.
   */
  const updateNames = (
    model: TerritoryModel,
    camera: Camera,
    now: number,
    cameraMoving: boolean,
    radius: number,
    slotCount: number,
    showing: boolean,
  ) => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    overlay.setVisible(showing);
    if (!showing) {
      clearTerritoryNameBoxes();
      return;
    }

    if (namesSerialRef.current !== serialRef.current) {
      namesSerialRef.current = serialRef.current;
      nameEntriesRef.current = territoryNameEntries(model);
      nameEntryByKeyRef.current = new Map(nameEntriesRef.current.map((entry) => [entry.key, entry]));
      overlay.setEntries(nameEntriesRef.current);
      nameAnchorsStaleRef.current = true;
      // A hovered name that no longer exists never fires its pointerleave: let go of it here.
      const hovered = nameHoverRef.current;
      if (hovered) {
        nameHoverRef.current = nameEntryByKeyRef.current.get(hovered.key) ?? null;
        if (!nameHoverRef.current && useTerritoryHoverStore.getState().hover?.groupKey === hovered.key) {
          setHover(null);
        }
      }
    }

    let anchorsMoved = false;
    if (
      nameAnchorsStaleRef.current ||
      (lastMovedAtRef.current > nameAnchorsAtRef.current && now - nameAnchorsAtRef.current >= NAME_ANCHOR_REFRESH_MS)
    ) {
      const pool = nodeGpuPoolRef.current;
      const pad = radius * NAME_ANCHOR_PAD;
      nameAnchorsRef.current = {
        regions: measureNameAnchors({
          positions: pool.positionData,
          groupOfSlot: field.slotGroups,
          slotKeeps: field.slotKeeps,
          slotCount,
          groupCount: model.territories.regions.length,
          pad,
        }),
        families: measureNameAnchors({
          positions: pool.positionData,
          groupOfSlot: field.slotGroups,
          slotKeeps: field.slotKeeps,
          slotCount,
          groupCount: model.territories.families.length,
          pad,
          remap: model.unitOfRegion,
        }),
        // The whole outlined scene as one group: how far past fit the camera is.
        scene: measureNameAnchors({
          positions: pool.positionData,
          groupOfSlot: field.slotGroups,
          slotKeeps: field.slotKeeps,
          slotCount,
          groupCount: 1,
          pad: 0,
          remap: new Int32Array(model.territories.regions.length),
        }),
      };
      nameAnchorsAtRef.current = now;
      nameAnchorsStaleRef.current = false;
      namesDirtyRef.current = true;
      anchorsMoved = true;
    }
    const anchors = nameAnchorsRef.current;
    if (!anchors) return;

    if (
      cameraMoving &&
      (!viewsClose(camera.matrixWorldInverse.elements, restViewRef.current.elements) ||
        !viewsClose(camera.projectionMatrix.elements, restProjectionRef.current.elements))
    ) {
      restViewRef.current.copy(camera.matrixWorldInverse);
      restProjectionRef.current.copy(camera.projectionMatrix);
      lastCameraMoveAtRef.current = now;
      namesDirtyRef.current = true;
      // One wake-up timer, not one per moving frame: when it fires early it waits out the rest.
      if (namesRestTimerRef.current === null) {
        const wake = (delay: number) => {
          namesRestTimerRef.current = window.setTimeout(() => {
            const left = NAME_REST_MS - (performance.now() - lastCameraMoveAtRef.current);
            if (left > 0) {
              wake(left + 20);
              return;
            }
            namesRestTimerRef.current = null;
            renderQueue.requestFrame("territories-names-rest");
          }, delay);
        };
        wake(NAME_REST_MS + 20);
      }
    }
    const cameraAtRest = now - lastCameraMoveAtRef.current >= NAME_REST_MS;

    nameViewProjectionRef.current
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(meshRef.current?.matrixWorld ?? IDENTITY);
    const view = nameViewRef.current;
    view.viewProjection = nameViewProjectionRef.current.elements;
    view.projectionScaleY = camera.projectionMatrix.elements[5]!;
    view.width = size.width;
    view.height = size.height;

    if (cameraAtRest && namesDirtyRef.current) {
      // A folded Group's hub label names it (with its count), so its territory name is not drawn.
      const folded = new Set([...foldPlanOf(brain).hubs.values()].map((hub) => hub.groupId));
      const foldedNames = foldedNameKeys(model, nameEntriesRef.current, folded, getHost().preferredLayout === "thin");
      const drawn = foldedNames.size === 0 ? nameEntriesRef.current : nameEntriesRef.current.filter((entry) => !foldedNames.has(entry.key));
      const { candidates } = nameCandidatesFor(drawn, anchors, model.unitOfRegion, view, hotNameRef.current);
      const sceneRadius = projectNameAnchor(anchors.scene, 0, view.viewProjection, view.projectionScaleY, view)?.radius;
      const placed = placeTerritoryNames(candidates, {
        width: size.width,
        height: size.height,
        previous: shownNamesRef.current,
        ...(sceneRadius === undefined ? {} : { sceneRadius }),
      });
      overlay.show(placed);
      shownNamesRef.current = new Set(placed.map((name) => name.key));
      // The node labels keep off these boxes (`LabelInjector`, the label budget's obstacles).
      publishTerritoryNameBoxes(
        placed.map((name) => territoryNameBox(name, nameEntryByKeyRef.current.get(name.key)?.text ?? "")),
      );
      namesDirtyRef.current = false;
      return;
    }
    if (!cameraMoving && !anchorsMoved) return;
    // Between placements a shown name follows its Group's projected centroid.
    for (const key of shownNamesRef.current) {
      const entry = nameEntryByKeyRef.current.get(key);
      if (!entry) continue;
      const source = entry.target.kind === "family" ? anchors.families : anchors.regions;
      const spot = projectNameAnchor(
        source,
        entry.target.index,
        view.viewProjection,
        view.projectionScaleY,
        view,
        followSpotRef.current,
      );
      if (spot) overlay.move(key, spot.x, spot.y);
    }
  };

  useFrame((state, rawDelta) => {
    if (!supported || contextLostRef.current) return;
    const delta = Math.min(rawDelta, MAX_FRAME_DELTA);
    const camera = state.camera;
    const pool = nodeGpuPoolRef.current;
    checkModel();
    const model = modelRef.current;

    // The pool grew (more nodes than slots): size what was sized from its capacity again, and write
    // every slot's region again below. One number compared per frame; the rest runs on a growth only.
    if (poolGenerationRef.current !== pool.generation) {
      poolGenerationRef.current = pool.generation;
      field.ensureCapacity(pool.capacity);
      activeSlotsRef.current = activeSlotsFor(activeSlotsRef.current, pool.capacity);
      lastSlotCountRef.current = -1;
      spacingRef.current = null;
      dirtyRef.current = true;
    }

    // Which region each pool slot seeds, rewritten only when the model, the slot mapping or the fold change.
    const slotCount = pool.getHighWaterMark();
    const foldPlan = foldPlanOf(brain);
    if (
      model &&
      (foldPlan !== lastFoldPlanRef.current ||
        serialRef.current !== lastSerialRef.current ||
        nodePositionVersionRef.current !== lastSlotVersionRef.current ||
        slotCount !== lastSlotCountRef.current)
    ) {
      const regionIndexByNode = model.territories.regionIndexByNode;
      // A member a fold hides keeps seeding its Group's territory (ticket semantra/supernodes/045), except in
      // a host's pane: there a collapsed Group leaves no outline behind, only its hub's.
      const hiddenByFold = getHost().preferredLayout === "thin" ? null : foldPlan.hubOf;
      field.writeSlotGroups(
        slotCount,
        (slot) => {
          const id = pool.getNodeIdAtSlot(slot);
          return id === null ? -1 : (regionIndexByNode.get(id) ?? -1);
        },
        (slot) => {
          const id = pool.getNodeIdAtSlot(slot);
          return id !== null && hiddenByFold !== null && hiddenByFold.has(id);
        }
      );
      // A fold that opens or shuts a Group changes which names are drawn.
      if (foldPlan !== lastFoldPlanRef.current) namesDirtyRef.current = true;
      lastFoldPlanRef.current = foldPlan;
      const newModel = lastSerialRef.current !== serialRef.current;
      if (newModel) {
        // Region indices changed: a legend row's marks are found again for the new regions.
        markedRef.current = NO_MARKS;
        pointerKeyRef.current = "";
      }
      // New regions: show the hues their families are remembered by right away; the recolour refines them.
      if (newModel && hueByKeyRef.current.size > 0) {
        applyColors(
          rememberedHueColors(
            model.familyKeys,
            hueByKeyRef.current,
            model.unitOfRegion,
            model.shadeOfRegion,
            model.fixedColorOfUnit,
          ),
          model.unitOfRegion,
        );
        colorsReadyRef.current = true;
        publishColors(model);
      }
      lastSerialRef.current = serialRef.current;
      lastSlotVersionRef.current = nodePositionVersionRef.current;
      lastSlotCountRef.current = slotCount;
      nameAnchorsStaleRef.current = true;
      dirtyRef.current = true;
    }
    if (!model) {
      // A new brain: draw nothing stale until its groups are ready.
      field.displayMesh.visible = false;
      overlayRef.current?.setVisible(false);
      dirtyRef.current = true;
      return;
    }

    const positionsVersion = pool.positionTexture.version;
    const positionsMoved = positionsVersion !== lastPositionsVersionRef.current;
    const now = performance.now();
    if (positionsMoved && lastPositionsVersionRef.current !== -1) {
      lastMovedAtRef.current = now;
      // Wake the demand loop once the layout has been still long enough to re-check hues.
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = window.setTimeout(() => {
        settleTimerRef.current = null;
        renderQueue.requestFrame("territories-settle");
      }, LAYOUT_SETTLE_MS + 50);
    }

    // Typical spacing, in world units: re-measured on a throttle while the layout moves.
    if (
      spacingRef.current === null ||
      (positionsMoved && now - spacingMeasuredAtRef.current > SPACING_REFRESH_MS)
    ) {
      spacingMeasuredAtRef.current = now;
      const active = activeSlotsRef.current;
      let count = 0;
      for (let slot = 0; slot < slotCount; slot += 1) {
        if (field.slotGroups[slot]! >= 0 && seedsTerritory(pool.positionData[slot * 4 + 3]!, field.slotKeeps[slot] === 1)) {
          active[count] = slot;
          count += 1;
        }
      }
      const measured = estimateTypicalSpacing(pool.positionData, active.subarray(0, count));
      if (measured !== null) {
        const previous = spacingRef.current;
        spacingRef.current = previous === null ? measured : previous + (measured - previous) * 0.5;
      }
      if (count > 0) {
        const centroid = centroidRef.current.set(0, 0, 0);
        centroidMeasuredRef.current = true;
        for (let index = 0; index < count; index += 1) {
          const offset = active[index]! * 4;
          centroid.x += pool.positionData[offset]! / count;
          centroid.y += pool.positionData[offset + 1]! / count;
          centroid.z += pool.positionData[offset + 2]! / count;
        }
      }
    }
    // The layout's spacing, floored on screen at the territories' depth: zoomed out on a big
    // model they keep a reach that shows, merging into one region per Group.
    const depth = centroidMeasuredRef.current ? camera.position.distanceTo(centroidRef.current) : 0;
    const spacing = screenFlooredSpacing(
      spacingRef.current ?? FALLBACK_SPACING,
      depth > 0 ? worldUnitsPerScreenPixel(camera, depth, size.height) : 0
    );
    const radius = reach * spacing;

    // Hues: on new groups or a reach change right away; on reach drift or a settled layout, at most once per settle.
    const lastRecolor = recolorRef.current;
    const drifted =
      lastRecolor.radius > 0 && Math.abs(radius - lastRecolor.radius) / lastRecolor.radius > RECOLOR_RADIUS_DRIFT;
    const settled = lastMovedAtRef.current > lastRecolor.at && now - lastMovedAtRef.current >= LAYOUT_SETTLE_MS;
    if (
      lastRecolor.serial !== serialRef.current ||
      lastRecolor.reach !== reach ||
      (drifted && now - lastRecolor.at >= LAYOUT_SETTLE_MS) ||
      settled
    ) {
      requestRecolor(model, radius, slotCount);
      recolorRef.current = { serial: serialRef.current, reach, radius, at: now };
    }
    applyRecolor(model);

    camera.updateMatrixWorld();
    const viewChanged = !camera.matrixWorldInverse.equals(lastViewRef.current);
    const projectionChanged = !camera.projectionMatrix.equals(lastProjectionRef.current);
    const radiusChanged = Math.abs(radius - lastRadiusRef.current) > 1e-6;

    let rebuilt = false;
    if (dirtyRef.current || positionsMoved || viewChanged || projectionChanged || radiusChanged) {
      const modelMatrix = meshRef.current?.matrixWorld ?? IDENTITY;
      viewProjectionRef.current
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(modelMatrix);
      const maxReachPx = maxSeedRadiusPx({
        positions: pool.positionData,
        slotGroups: field.slotGroups,
        slotKeeps: field.slotKeeps,
        slotCount,
        viewProjection: viewProjectionRef.current.elements,
        projectionScaleY: camera.projectionMatrix.elements[5]!,
        radius,
        pxPerNdc: field.pxPerNdc,
      });
      const frame = frameInputRef.current;
      const stepsKey = `${field.fieldSize.width}x${field.fieldSize.height}:${Math.ceil(Math.log2(Math.max(1, maxReachPx)))}`;
      if (stepsKey !== stepsKeyRef.current) {
        stepsKeyRef.current = stepsKey;
        frame.steps = territoryJfaSteps(field.fieldSize.width, field.fieldSize.height, maxReachPx);
      }
      frame.positions = pool.positionTexture;
      frame.poolSize = pool.textureSize;
      frame.modelMatrix = modelMatrix;
      frame.radius = radius;
      frame.maxReachPx = maxReachPx;
      field.render(gl, camera, frame);
      fieldBuiltRef.current = true;
      lastViewRef.current.copy(camera.matrixWorldInverse);
      lastProjectionRef.current.copy(camera.projectionMatrix);
      lastPositionsVersionRef.current = positionsVersion;
      lastRadiusRef.current = radius;
      dirtyRef.current = false;
      rebuilt = true;
    }

    // Nothing shows until the field exists and its groups have colours (no black first frame).
    const showing = fieldBuiltRef.current && colorsReadyRef.current;
    field.displayMesh.visible = showing;

    // Hover: a name under the cursor wins, then a legend row pointing at a Group of this line
    // (#129); else re-pick when the cursor or the camera moved, or the field changed under a
    // still cursor. Never while a node or canvas menu is open (the card would sit on the menu), a
    // node drag, a camera gesture, or a node is hovered: then the node is what is hovered, and its
    // card would cover the node's full-name pill (#224; design.md, a node opens no hover box).
    const movedCamera = cameraMoved();
    const suppressed =
      useSimulationConfigStore.getState().isDragActive ||
      useCameraControlsStore.getState().isUserGestureActive ||
      useRadialMenuStore.getState().isOpen ||
      useHoverStore.getState().hoveredNodeIds.size > 0;
    const nameHover = nameHoverRef.current;
    const pointed = useGroupPointerStore.getState().pointed;
    const pointer = pointed !== null && pointed.groupingQueryId === model.outline.queryId ? pointed : null;
    if (!pointer) releasePointer();
    if (nameHover) {
      hoverGroupRef.current = nameHover.target.kind === "region" ? nameHover.target.index : -1;
      hoverFamilyRef.current = nameHover.target.kind === "family" ? nameHover.target.index : -1;
      hoverMarkedRef.current = false;
    } else if (pointer) {
      applyPointer(model, pointer);
    } else if (!isOverRef.current || suppressed) {
      // Re-pick once the gesture or menu ends, even if the cursor never moves again.
      if (suppressed) needsPickRef.current = true;
      if (
        hoverGroupRef.current !== -1 ||
        hoverFamilyRef.current !== -1 ||
        hoverMarkedRef.current ||
        useTerritoryHoverStore.getState().hover
      ) {
        clearHover();
      }
    } else if (needsPickRef.current || movedCamera || rebuilt) {
      needsPickRef.current = false;
      pick(camera, radius);
    }
    // The current step comes last: a name, a legend row or a hovered territory holds the mark first.
    if (!nameHover && !pointer && hoverGroupRef.current === -1 && hoverFamilyRef.current === -1) applyStep(model);
    setHotName(
      nameHover?.key ??
        (pointer ? pointedNameKey(pointer.groupId) : null) ??
        (hoverGroupRef.current === -1 ? null : nameKeyForRegion(model, hoverGroupRef.current)),
    );

    // The links follow what is pointed at: a legend row's Groups, a territory, or a whole family.
    const focus = focusRef.current;
    const focusMarked = hoverMarkedRef.current ? markedRef.current : null;
    if (
      focus.model !== model ||
      focus.group !== hoverGroupRef.current ||
      focus.family !== hoverFamilyRef.current ||
      focus.marked !== focusMarked
    ) {
      focus.model = model;
      focus.group = hoverGroupRef.current;
      focus.family = hoverFamilyRef.current;
      focus.marked = focusMarked;
      publishEdgeFocus(focusedRegions(model, focus.group, focus.family, focus.marked));
    }

    // Hover highlight fades in and out; the whole layer fades in once.
    const hovering = hoverGroupRef.current !== -1 || hoverFamilyRef.current !== -1 || hoverMarkedRef.current;
    if (hovering) {
      shownHoverGroupRef.current = hoverGroupRef.current;
      shownHoverFamilyRef.current = hoverFamilyRef.current;
      shownHoverMarkedRef.current = hoverMarkedRef.current;
    }
    const hoverTarget = hovering ? 1 : 0;
    const hoverStep = delta / HOVER_FADE_SECONDS;
    hoverMixRef.current =
      hoverTarget > hoverMixRef.current
        ? Math.min(1, hoverMixRef.current + hoverStep)
        : Math.max(0, hoverMixRef.current - hoverStep);
    if (hoverMixRef.current === 0) {
      shownHoverGroupRef.current = -1;
      shownHoverFamilyRef.current = -1;
      shownHoverMarkedRef.current = false;
    }
    if (showing) opacityRef.current = Math.min(1, opacityRef.current + delta / FADE_IN_SECONDS);
    renderQueue.setContinuous(RENDER_REASON_HOVER, hoverMixRef.current !== hoverTarget);
    renderQueue.setContinuous(RENDER_REASON_FADE, showing && opacityRef.current < 1);

    const display = displayInputRef.current;
    display.hoverGroup = shownHoverGroupRef.current;
    display.hoverFamily = shownHoverFamilyRef.current;
    display.hoverMarked = shownHoverMarkedRef.current;
    display.hoverMix = hoverMixRef.current;
    display.lineWidthPx = TERRITORY_LINE_WIDTH_PX * dpr;
    display.opacity = opacityRef.current;
    display.nested = model.territories.nested;
    field.setDisplay(display);

    updateNames(model, camera, now, viewChanged || projectionChanged, radius, slotCount, showing);
    // No name draws across a hovered node's label and full-name pill (#224).
    overlayRef.current?.keepClear(hoveredNameBoxes());
  });

  if (!supported) return null;
  return <primitive object={field.displayMesh} />;
};

/** The territories for a given Outline Grouping result: nothing without Groups to draw. */
const NO_HIDDEN: readonly string[] = [];
const NO_COLORS: Readonly<Record<string, string>> = {};

export const TerritoriesLayerView = ({
  outline,
  reach,
  hidden = NO_HIDDEN,
  groupColors = NO_COLORS,
}: {
  outline: GroupingResult | undefined;
  reach: number;
  hidden?: readonly string[];
  groupColors?: Readonly<Record<string, string>>;
}) => {
  if (!outline || outline.groups.length === 0) return null;
  return <TerritoriesRenderer reach={reach} outline={outline} hidden={hidden} groupColors={groupColors} />;
};

/**
 * Territories (#115, #124): a soft, map-like region behind each Group of the
 * Grouping holding the Outline switch, with a thin line where two meet (a
 * heavier one between the families of a nested Grouping) and the Groups'
 * names on the map. Driven entirely by the query set: the Outline Grouping
 * says what to draw, the territory entry (`territoryQuery.ts`) how far it
 * reaches. With nothing outlined this renders nothing and registers nothing,
 * so territories cost zero. (An old scene's territory entry is migrated into a
 * Grouping line as it loads, by `territoryQuery.ts`.)
 *
 * Mount after `GraphFrameSync` so this frame's node positions are already in
 * the pool texture when the field is built.
 */
export const TerritoriesLayer = () => {
  // A fold that climbs Louvain's levels nests the folded Groups inside the Groups the Scene draws.
  const outline = useFoldedOutline(useActiveGroupings().outline);
  const reach = useQueryProjection(selectTerritoryReach);
  const hidden = useQueryProjection(selectOutlineHiddenTerritories);
  const groupColors = useQueryProjection(selectOutlineGroupColors);
  const fill = useGraphVisualStyleStore((state) => state.look.territory.opacity);
  useEffect(() => setTerritoryFillScale(fill), [fill]);
  return <TerritoriesLayerView outline={outline} reach={reach} hidden={hidden} groupColors={groupColors} />;
};
