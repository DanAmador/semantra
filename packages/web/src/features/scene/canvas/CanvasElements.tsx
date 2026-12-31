import { Grid } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { DoubleSide, type Mesh } from "three";

import { CameraDimensionalityTransition } from "./CameraDimensionalityTransition";
import { CameraLensTransition } from "./CameraLensTransition";
import { CameraProvider } from "./CameraProvider";
import { GraphAutoFit } from "./GraphAutoFit";
import { resolveOriginGridFade } from "./originGridFade";
import { PostProcessing } from "./PostProcessing";
import { SceneLighting } from "./SceneLighting";
import { useLiveReducedMotionRef } from "./useLiveReducedMotionRef";
import { useSceneTheme } from "./useSceneTheme";

import { EventHandlers } from "@/features/interaction/ui/CanvasInteractionEvents";
import { CanvasNativeMenuSuppressor } from "@/features/interaction/ui/CanvasNativeMenuSuppressor";
import { OrbitTracker } from "@/features/interaction/ui/OrbitTracker/OrbitTracker";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import { Graph } from "@/features/scene/graph/view/Graph";
import { LabelOverlay } from "@/features/scene/graph/view/Graph/LabelOverlay";
import { ViewCube } from "@/features/scene/viewcube/ViewCube";
import { useDevModeStore } from "@/shared/config/devMode";

// Deferred out of the eager scene chunk: r3f-perf is only needed when the
// perf overlay is toggled on, so it's loaded lazily rather than bundled with
// every scene render. A plugin's build leaves it out: only the Settings page turns
// the overlay on, an embedded app has no way there, and the store's `main.js` has a size limit.
const Perf = __SEMANTRA_EMBEDDED__
  ? null
  : lazy(() => import("r3f-perf").then((module) => ({ default: module.Perf })));

// The grid is a circular disc pinned at the world origin (0,0,0) that resizes to
// enclose the graph. `radius` below is the disc's fade radius; every other
// dimension derives from it.
const SCENE_GRID_MIN_RADIUS = 260; // disc still reads as an origin marker when empty/tiny
const SCENE_GRID_MAX_RADIUS = 4000; // safety clamp against far-flung outliers
const SCENE_GRID_BUFFER = 1.2; // enclose the graph + 20% breathing room
// Plane half-size must exceed the fade radius so the *square* plane edge sits
// outside the closed circle and is never visible. (Half-size = radius * margin.)
const SCENE_GRID_PLANE_MARGIN = 1.18;
const SCENE_GRID_FADE_STRENGTH = 1.4; // crisp-ish circular rim (linear at 1, tighter above)
const SCENE_GRID_TARGET_CELLS = 20; // ~cells across the radius → drives cellSize
const SCENE_GRID_RECOMPUTE_S = 0.35; // throttle: recheck the enclosing radius ~3×/s
const SCENE_GRID_QUANTIZE = 50; // snap radius so settling jitter doesn't churn re-renders
// Base line weights the fade (M7) scales toward 0 as the scene gains nodes.
const SCENE_GRID_CELL_THICKNESS = 0.55;
const SCENE_GRID_SECTION_THICKNESS = 1.35;

/** The two line-weight uniforms `resolveOriginGridFade`'s result is written onto. */
interface OriginGridMaterial {
  cellThickness: number;
  sectionThickness: number;
}

// Snap the minor-cell size to a "nice" world-unit so line density stays legible
// (and intentional-looking) across tiny and huge graphs alike.
const SCENE_GRID_NICE_CELL_STEPS = [10, 25, 50, 100, 250, 500, 1000];
const pickNiceCellSize = (target: number) =>
  SCENE_GRID_NICE_CELL_STEPS.find((step) => step >= target) ??
  SCENE_GRID_NICE_CELL_STEPS[SCENE_GRID_NICE_CELL_STEPS.length - 1];

// Radius of the smallest origin-centered sphere that encloses every node. Since
// the disc is pinned at the origin, we measure distance *from the origin* (not
// from the graph's centroid) so the disc always covers the graph even if the
// layout drifts. 3D distance keeps it correct in both 2D and 3D projections.
const resolveEnclosingRadius = (
  nodeLookup: ReadonlyMap<string, SimulationNode>,
): number => {
  if (nodeLookup.size === 0) return SCENE_GRID_MIN_RADIUS;
  let maxDistSq = 0;
  for (const node of nodeLookup.values()) {
    const x = node.x ?? 0;
    const y = node.y ?? 0;
    const z = node.z ?? 0;
    const distSq = x * x + y * y + z * z;
    if (distSq > maxDistSq) maxDistSq = distSq;
  }
  const raw = Math.sqrt(maxDistSq) * SCENE_GRID_BUFFER;
  const clamped = Math.min(
    SCENE_GRID_MAX_RADIUS,
    Math.max(SCENE_GRID_MIN_RADIUS, raw),
  );
  return Math.ceil(clamped / SCENE_GRID_QUANTIZE) * SCENE_GRID_QUANTIZE;
};

const SceneOriginGrid = () => {
  const { nodeLookupRef } = useGraphProjectionRuntime();
  const [radius, setRadius] = useState(() =>
    resolveEnclosingRadius(nodeLookupRef.current),
  );
  const elapsedRef = useRef(0);
  const gridRef = useRef<Mesh>(null);
  // Fade starts wherever the scene already is at mount (no pop-in sweep if a
  // restored scene already has nodes).
  const fadeRef = useRef(nodeLookupRef.current.size === 0 ? 1 : 0);
  // Live, not read-once-at-mount (fix round 1, I1): tracks the OS setting for
  // as long as the canvas stays mounted, via `useLiveReducedMotionRef`.
  const reducedMotionRef = useLiveReducedMotionRef();
  // Grid lines follow the active theme (#131): quiet rules on paper or on ink.
  const { chrome } = useSceneTheme();

  // Re-derive the enclosing radius on a throttle rather than per frame: node
  // positions keep shifting while the sim settles, but the quantized radius only
  // changes occasionally, and returning the identical value bails the re-render.
  useFrame((_, delta) => {
    elapsedRef.current += delta;
    if (elapsedRef.current >= SCENE_GRID_RECOMPUTE_S) {
      elapsedRef.current = 0;
      const next = resolveEnclosingRadius(nodeLookupRef.current);
      setRadius((prev) => (prev === next ? prev : next));
    }

    // M7: the grid fades out once the scene has any (visible/projected)
    // nodes, so it stops competing with the graph, and fades back in if the
    // scene empties out again. This writes straight onto the mounted grid
    // material's own uniforms rather than through a React prop: `cellThickness`/
    // `sectionThickness` below are passed as constants that never change
    // across re-renders, so react-three-fiber's prop diffing never re-applies
    // (and so never clobbers) this per-frame imperative write.
    const hasNodes = nodeLookupRef.current.size > 0;
    fadeRef.current = resolveOriginGridFade(fadeRef.current, hasNodes, delta, reducedMotionRef.current);
    const material = gridRef.current?.material as unknown as OriginGridMaterial | undefined;
    if (material) {
      material.cellThickness = SCENE_GRID_CELL_THICKNESS * fadeRef.current;
      material.sectionThickness = SCENE_GRID_SECTION_THICKNESS * fadeRef.current;
    }
  });

  const { planeSize, cellSize, sectionSize } = useMemo(() => {
    const cell = pickNiceCellSize(radius / SCENE_GRID_TARGET_CELLS);
    return {
      planeSize: radius * 2 * SCENE_GRID_PLANE_MARGIN,
      cellSize: cell,
      sectionSize: cell * 5,
    };
  }, [radius]);

  return (
    <Grid
      ref={gridRef}
      args={[planeSize, planeSize]}
      cellSize={cellSize}
      side={DoubleSide}
      cellThickness={SCENE_GRID_CELL_THICKNESS}
      cellColor={chrome.muted}
      sectionSize={sectionSize}
      sectionThickness={SCENE_GRID_SECTION_THICKNESS}
      // Neutral warm-ink chrome token (design.md "UI color is not data color"), not the
      // ember/teal the owner rejected for scene chrome (Sep 27 colour feedback, M7).
      sectionColor={chrome.border}
      // fadeFrom={0} anchors the radial fade to the world origin (not the camera),
      // so the disc is a fixed origin landmark; the fade closes exactly at
      // `fadeDistance`, and the larger plane keeps its square edge out of frame.
      fadeFrom={0}
      fadeDistance={radius}
      fadeStrength={SCENE_GRID_FADE_STRENGTH}
      renderOrder={10}
      raycast={() => null}
    />
  );
};

export const CanvasElements = () => {
  const showPerf = useDevModeStore((state) => state.perfOverlayEnabled);

  return (
    <CameraProvider>
      <CameraLensTransition />
      <CameraDimensionalityTransition />
      <GraphAutoFit />
      <EventHandlers />
      <SceneLighting />
      <CanvasNativeMenuSuppressor />
      {showPerf && Perf ? (
        <Suspense fallback={null}>
          <Perf position="top-left" />
        </Suspense>
      ) : null}

      <Graph>
        <LabelOverlay />
        <OrbitTracker />
        <SceneOriginGrid />
        {/* Inside <Graph> (like SceneOriginGrid) so it can read live node positions/colors
            for its starfield minimap; its own <Hud> portal renders independent of tree depth. */}
        <ViewCube />
      </Graph>
      <PostProcessing />
    </CameraProvider>
  );
};
