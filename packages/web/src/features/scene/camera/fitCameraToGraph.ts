import type CameraControls from "camera-controls";
import { Box3, Matrix4, Quaternion, Vector3, type PerspectiveCamera, type Sphere } from "three";

import { minimumFramingRadius } from "@/features/scene/camera/framingRadius";
import {
  boundingSphereOfSimulationNodes,
  liveSimulationPositions,
  readFramingScale,
} from "@/features/scene/camera/framingScale";
import {
  clampToControlsDistance,
  fillShare,
  frameExtentIntoFreeArea,
  readFramingCanvasSize,
  readFramingInsets,
  type ViewPoint,
} from "@/features/scene/camera/freeAreaFraming";
import { groupSinkDiscs } from "@/features/scene/camera/groupSinkDiscs";
import { maxDistanceForRadius } from "@/features/scene/camera/maxDistanceForRadius";
import { cancelActiveFrameRequest } from "@/features/scene/camera/resultFraming";
import { useSimulationStore } from "@/features/scene/graph/simulation/state/simulationStore";
import { prefersReducedMotion } from "@/shared/lib/motion";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useCameraDirectorStore } from "@/shared/store/cameraDirectorStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

/**
 * The graph's body: every node within this many robust radii of its centre
 * (`boundingSphereOfSimulationNodes`: every node under 20 of them, the 95th
 * percentile from there, H2). The sphere Fit used to frame was padded to
 * reach exactly this far, so the nodes a Fit shows are the ones it always
 * showed; the few flung farther still do not shrink it.
 */
const BODY_REACH = 1.3;
/**
 * Share of the free area the body's extent may span, each way. The rest is
 * the margin: room for the nodes' own size and for a Group's territory, which
 * reaches past its outermost nodes.
 */
export const FIT_FILL = 0.88;
/**
 * Pixels Fit keeps, at least, between the outermost nodes and each edge of the
 * free area on a phone-sized canvas (narrower than `COMPACT_CANVAS_PX`): a
 * Group's name and territory reach about this far past its nodes whatever the
 * screen's size, and `FIT_FILL`'s share of 393 px is some 20 px a side. A wider
 * canvas keeps `FIT_FILL` alone.
 */
const FIT_MIN_MARGIN_PX = 44;
const COMPACT_CANVAS_PX = 640;
const minMarginPx = (canvasPx: { width: number } | undefined): number =>
  canvasPx && canvasPx.width < COMPACT_CANVAS_PX ? FIT_MIN_MARGIN_PX : 0;

/** The box a Fit would fit the graph in now, in CSS px, or null before the Scene is measured. */
export const readFitBox = (): { width: number; height: number } | null => {
  const canvasPx = readFramingCanvasSize();
  if (!canvasPx) return null;
  const insets = readFramingInsets();
  const margin = minMarginPx(canvasPx);
  const width = canvasPx.width * (1 - insets.left - insets.right);
  const height = canvasPx.height * (1 - insets.top - insets.bottom);
  return { width: width * fillShare(FIT_FILL, margin, width), height: height * fillShare(FIT_FILL, margin, height) };
};
const MIN_DIST = 200;
/**
 * A last ceiling, half the Scene camera's far plane (`Viewport.tsx`, 500,000), so a frame never
 * puts the graph's far side past it. The zoom-out limit the controls hold is the graph's own
 * (`maxDistanceForRadius`) and does the real capping. This was 50,000: a 35,571-node monorepo in
 * Tree reaches some 26,600 from its centre and needs about 90,000, so Fit and an arrival's frame
 * both stopped at 50,000 with the tree's outer branches off screen.
 */
const MAX_DIST = 250_000;

type FitCameraControls = CameraControls | CameraControlsImpl;

/** Unsubscribes the store listener of an explicit Fit that is waiting for
 * the user's camera gesture to end, or null when none is waiting. */
let pendingDeferredFit: (() => void) | null = null;

/** The store's `cameraMoveGeneration` when a Fit last landed (0: none yet). */
let cameraMovesAtLastFit = 0;

/** The frame the camera was last given by a Fit (or an arrival's frame), or null before the first. */
let lastFitFrame: GraphFrame | null = null;

/**
 * Whether the person has moved the camera since a Fit last put it on the
 * whole graph (#206). From then on the camera is where they chose to look,
 * and a Dataset that loads into the Scene leaves it there
 * (`arrivalFraming.ts`), as does a preset switch an import makes
 * (`presetActions.ts`).
 *
 * What counts: a drag on the canvas that orbited, panned or dollied, and a
 * wheel zoom (`cameraControlsStore.cameraMoveGeneration`). What does not: a
 * click (a press and release with no move, which selects), and every move the
 * app makes itself, asked for or not (a Fit, a frame of a result, a focus on
 * a node or a selection, the keyboard walk, the view cube's turn), since
 * none of them is a gesture on the camera.
 */
export const personMovedCameraSinceFit = (): boolean =>
  useCameraControlsStore.getState().cameraMoveGeneration !== cameraMovesAtLastFit;

/** What a Fit frames: the graph's body, and the smallest frame it may get. */
interface FitSubject {
  /** Around every node (the 95th percentile from 20 nodes up), where the nodes are NOW. */
  sphere: Sphere;
  /** The body's nodes (`BODY_REACH`). */
  body: Vector3[];
  /** The shared framing floor for this Scene (`minimumFramingRadius`), as every other frame's. */
  floorRadius: number;
  /**
   * The radius the zoom-out limit is sized from: every node's distance from
   * the middle of their bounding box, at most (as `useNodeStatsFrame` measures it).
   */
  limitRadius: number;
}

/**
 * The graph as Fit sees it, read where the nodes are NOW
 * (`liveSimulationPositions`: the worker-synced layout, not the spawn seeds
 * frozen in `nodeLookup`), or null when the scene is empty.
 */
function readFitSubject(): FitSubject | null {
  const state = useSimulationStore.getState();
  if (state.nodeLookup.size === 0) return null;
  const positions = liveSimulationPositions(state);
  const sphere = boundingSphereOfSimulationNodes(positions);
  if (!sphere) return null;
  const reach = BODY_REACH * sphere.radius;
  const points = positions.map((node) => new Vector3(node.x ?? 0, node.y ?? 0, node.z ?? 0));
  const middle = new Box3().setFromPoints(points).getCenter(new Vector3());
  return {
    sphere,
    body: points.filter((point) => point.distanceTo(sphere.center) <= reach),
    floorRadius: minimumFramingRadius(readFramingScale(state.nodeLookup.keys())),
    limitRadius: points.reduce((most, point) => Math.max(most, point.distanceTo(middle)), 0),
  };
}

/**
 * The rotation the camera will have once it stops turning. A Fit keeps the
 * view direction, but "the direction" is the one a turn in flight ends at
 * (a view cube click's animated `rotateTo`), not the one it is passing
 * through: a Fit pressed mid-turn read the extent along axes the camera was
 * about to leave, and framed a flat layout seen edge on. camera-controls
 * gives the end position and target; the camera looks from one at the other.
 * Controls that cannot say (a test double) are taken as at rest.
 */
const restingRotation = (controls: FitCameraControls): Quaternion => {
  const camera = controls.camera;
  if (typeof controls.getPosition !== "function" || typeof controls.getTarget !== "function") {
    return camera.quaternion;
  }
  const position = controls.getPosition(new Vector3(), true);
  const target = controls.getTarget(new Vector3(), true);
  if (!(position.distanceToSquared(target) > 0)) return camera.quaternion;
  return new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(position, target, camera.up));
};

/**
 * The body as the camera will see it: each node's offset from the graph's
 * centre along the camera's own axes at rest (`restingRotation`). The Fit
 * keeps the view direction, so these are the axes it lands with.
 */
const bodyInView = ({ sphere, body }: FitSubject, controls: FitCameraControls): ViewPoint[] => {
  const rotation = restingRotation(controls);
  const right = new Vector3(1, 0, 0).applyQuaternion(rotation);
  const up = new Vector3(0, 1, 0).applyQuaternion(rotation);
  const toward = new Vector3(0, 0, 1).applyQuaternion(rotation);
  const offset = new Vector3();
  const seen = (point: Vector3): ViewPoint => {
    offset.subVectors(point, sphere.center);
    return { right: offset.dot(right), up: offset.dot(up), toward: offset.dot(toward) };
  };
  // The sinks of "Group by meaning" are the picture, not only the notes in them: whole, rims included.
  const rims = groupSinkDiscs().flatMap(({ center, radius }) => {
    const { right: across, up: high, toward: depth } = seen(center);
    return [
      { right: across - radius, up: high, toward: depth },
      { right: across + radius, up: high, toward: depth },
      { right: across, up: high - radius, toward: depth },
      { right: across, up: high + radius, toward: depth },
    ];
  });
  return [...body.map(seen), ...rims];
};

/**
 * An explicit Fit owns the camera from here on (fix round 4). Stops an
 * in-flight `focusAndFrameSphere` chain before its next leg (the director's
 * supersede token), so a result frame that is mid-animation cannot run its
 * `fitToSphere` after the Fit, and cancels a result frame that has not
 * dispatched yet. Automatic fits do not do this; they keep their old
 * behavior.
 */
const takeCameraFromProgrammaticFraming = () => {
  useCameraDirectorStore.getState().director?.supersedeFocus();
  cancelActiveFrameRequest();
};

/** Fit's frame of the graph: what the camera is given. */
export interface GraphFrame {
  /** The graph's centre, where the orbit target goes. */
  center: { x: number; y: number; z: number };
  /** Camera-to-target distance, within the controls' own limits. */
  distance: number;
  /** For `CameraControls.setFocalOffset(x, y, 0)`. */
  focalOffset: { x: number; y: number };
  /** Half the height the camera shows at the target, world units. */
  halfHeight: number;
  /**
   * The zoom-out limit cut the frame short, and the limit is not yet this
   * graph's: `useCameraConstraints` sizes it from node statistics refreshed
   * every 100 ms, so just after an arrival it is still the Scene's as it was
   * (an empty Scene's 400). Within a poll or two it grows and the frame is
   * the real one.
   */
  awaitsLimit: boolean;
}

/**
 * Under this share of the limit the graph's own radius gives
 * (`maxDistanceForRadius`), the controls' limit is taken as not caught up
 * yet. `useCameraConstraints` lets it lag a radius that drifts by up to a
 * tenth, so a limit that is current can sit a little under.
 */
const CURRENT_LIMIT_SHARE = 0.85;

/**
 * Fit's frame of the graph as it is now, in the part of the canvas the chrome
 * leaves free (#108): clear of the chrome's cards and of an open dock on
 * either side (`freeAreaFraming.ts`). The target is the graph's centre (the
 * view direction is kept, as every other frame keeps it; in 2D the rotation
 * is pinned to the flattened plane), the distance is the one at which the
 * graph's body fills the free area, and a focal offset centres it there.
 *
 * The distance is the one the body's extent needs, seen from where the camera
 * looks (#206, `frameExtentIntoFreeArea`), and never less than the shared
 * framing floor's: a one-node graph (or a few nodes packed together) would
 * otherwise be a close-up that fills the screen. Before, it was the distance
 * that fits the body's sphere, padded by 1.3, into the free area's short
 * side: at 1280 by 800 that asked for 8 times the graph's radius, past the
 * zoom-out limit of 6 (`maxDistanceForRadius`), so every Fit landed on the
 * limit, where a graph is half the canvas high at most.
 *
 * Doesn't use `controls.fitToSphere()`: Fit keeps its own distance limits.
 * camera-controls always drives the PerspectiveCamera (the orthographic lens
 * mirrors it), so its fov and aspect are the ones to use. Null for an empty
 * Scene.
 */
const graphFrameFor = (controls: FitCameraControls): GraphFrame | null => {
  const subject = readFitSubject();
  if (!subject) return null;
  const perspectiveCamera = controls.camera as PerspectiveCamera;
  let wanted = 0;
  const canvasPx = readFramingCanvasSize();
  const { distance, focalOffset } = frameExtentIntoFreeArea({
    points: bodyInView(subject, controls),
    verticalFovDegrees: perspectiveCamera.fov,
    aspect: perspectiveCamera.aspect,
    insets: readFramingInsets(),
    fill: FIT_FILL,
    minMarginPx: minMarginPx(canvasPx),
    canvasPx,
    perspective: useSimulationConfigStore.getState().cameraProjection === "perspective",
    minHalfExtent: subject.floorRadius,
    clampDistance: (fitDistance) => {
      wanted = Math.min(MAX_DIST, Math.max(MIN_DIST, fitDistance));
      return clampToControlsDistance(controls, wanted);
    },
  });
  const { x, y, z } = subject.sphere.center;
  const limit = controls.maxDistance;
  return {
    center: { x, y, z },
    distance,
    focalOffset,
    halfHeight: distance * Math.tan((perspectiveCamera.fov * Math.PI) / 360),
    awaitsLimit:
      distance < wanted &&
      typeof limit === "number" &&
      limit < CURRENT_LIMIT_SHARE * maxDistanceForRadius(subject.limitRadius, perspectiveCamera.aspect),
  };
};

/**
 * Gives the camera a frame, in one move. The focal offset is always set, so
 * an offset left by an earlier frame or a click's orbit re-anchor (#127)
 * never pulls a Fit off centre. From here the camera is on the whole graph
 * again: the count of the person's camera moves is taken (see
 * `personMovedCameraSinceFit`).
 *
 * Clears `orbitTarget` back to `null` (fix round 3 minor): every per-result
 * and per-block auto-frame now sets a "node"/"region" orbit target relaxing
 * `useCameraConstraints`' `minDistance`, but this "Fit" path
 * (`NavigationBar.tsx`, `RunFeedbackChip.tsx`) bypasses `CameraFocusHandler`
 * entirely and never knew to clear it — so the whole-graph `minDistance`
 * floor would never come back once ANY result had been auto-framed. Mirrors
 * `CameraFocusHandler.focusAll`'s unconditional clear on the same "fit
 * everything" intent.
 */
const giveCameraFrame = (
  controls: FitCameraControls,
  frame: GraphFrame,
  { explicit, enableTransition }: { explicit: boolean; enableTransition: boolean }
): void => {
  if (explicit) takeCameraFromProgrammaticFraming();
  const store = useCameraControlsStore.getState();
  store.setOrbitTarget(null);
  cameraMovesAtLastFit = store.cameraMoveGeneration;
  lastFitFrame = frame;
  void controls.moveTo(frame.center.x, frame.center.y, frame.center.z, enableTransition);
  void controls.dollyTo(frame.distance, enableTransition);
  void controls.setFocalOffset(frame.focalOffset.x, frame.focalOffset.y, 0, enableTransition);
};

/**
 * Fit: frames the graph where it is now. `enableTransition` is the caller's
 * choice: the Fit button, the F key and automatic fits animate (the default);
 * a caller with no person behind the press passes `!prefersReducedMotion()`
 * (the reframe after a preset switch or the 2D toggle, an arrival's settled
 * frame), since this path, unlike `CameraFocusHandler`, has no reduced-motion
 * check of its own.
 */
const fitResolvedCameraToGraph = (
  resolvedControls: FitCameraControls,
  options: { explicit: boolean; enableTransition: boolean }
): boolean => {
  const frame = graphFrameFor(resolvedControls);
  if (!frame) return false;
  giveCameraFrame(resolvedControls, frame, options);
  return true;
};

const clearPendingDeferredFit = () => {
  pendingDeferredFit?.();
  pendingDeferredFit = null;
};

/**
 * Waits for the user's own camera gesture to end, via the store's
 * `isUserGestureActive` rather than a `controlend` listener: a wheel
 * gesture never fires `controlend` (camera-controls cannot detect its end),
 * so a Fit clicked mid-scroll would otherwise wait for the NEXT drag.
 */
const deferFitUntilGestureEnds = (controls: FitCameraControls, enableTransition: boolean) => {
  clearPendingDeferredFit();
  pendingDeferredFit = useCameraControlsStore.subscribe((state) => {
    if (state.isUserGestureActive) return;
    clearPendingDeferredFit();
    fitResolvedCameraToGraph(controls, { explicit: true, enableTransition });
  });
};

export function fitCameraToGraph(
  controls?: CameraControls | null,
  options?: { force?: boolean; enableTransition?: boolean }
): boolean {
  const store = useCameraControlsStore.getState();
  const resolvedControls: FitCameraControls | null =
    controls ??
    store.cameraControls ??
    store.cameraControlsRef?.current ??
    null;

  if (!resolvedControls) return false;

  const isForced = options?.force ?? false;
  const enableTransition = options?.enableTransition ?? true;
  if (isForced) {
    // An explicit user Fit (fix round 4). It used to wait for `controlend`
    // whenever `cameraControlsActive` was true, but in manual mode that flag
    // is also true during a PROGRAMMATIC transition (CameraProvider's
    // `markActiveFromUpdate`). RunFeedbackChip shows Fit exactly while the
    // result auto-frame animates, so a click waited for a drag that never
    // came and the button looked dead. Now it only waits for the user's
    // own gesture, and otherwise acts at once, superseding the frame.
    if (store.isUserGestureActive) {
      if (useSimulationStore.getState().nodeLookup.size === 0) return false;
      deferFitUntilGestureEnds(resolvedControls, enableTransition);
      return true;
    }
    clearPendingDeferredFit();
    return fitResolvedCameraToGraph(resolvedControls, { explicit: true, enableTransition });
  }

  if (store.cameraMode === "manual") {
    return false;
  }

  if (store.cameraControlsActive) {
    // Cancel/ignore automatic fits when the user is actively interacting
    clearPendingDeferredFit();
    return false;
  }

  clearPendingDeferredFit();
  return fitResolvedCameraToGraph(resolvedControls, { explicit: false, enableTransition });
}

/**
 * How far a frame may differ from the one the camera already has and still be
 * that frame: a share of the distance, and a share of the height on screen
 * for the centre and the focal offset. Under it, moving the camera would show
 * nothing, and would still fire camera-controls' `update`.
 */
const SAME_FRAME_DISTANCE = 0.01;
const SAME_FRAME_SHIFT = 0.02;

const isSameFrame = (a: GraphFrame, b: GraphFrame): boolean => {
  const shift = SAME_FRAME_SHIFT * 2 * Math.max(a.halfHeight, b.halfHeight);
  return (
    Math.abs(a.distance - b.distance) <= SAME_FRAME_DISTANCE * Math.max(a.distance, b.distance) &&
    Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y, a.center.z - b.center.z) <= shift &&
    Math.hypot(a.focalOffset.x - b.focalOffset.x, a.focalOffset.y - b.focalOffset.y) <= shift
  );
};

/**
 * Keeps a graph that has just arrived in an empty Scene in view while its
 * layout settles (#206, asked by `arrivalFraming.ts` at every poll of the
 * wait). `shown` is the frame the camera was last given for this arrival, or
 * null before the first one. Returns the frame the camera has now.
 *
 * The first frame is a cut: the camera was looking at nothing. After it the
 * camera moves only when Fit's frame of the nodes where they are now is no
 * longer the one it has (`isSameFrame`), and then it eases there (a cut under
 * reduced motion): a Tree layout stands still from the start and is framed
 * once; a Force layout that is still spreading is followed out, where a
 * single look at its compact first state left it overflowing the view until
 * the settled Fit pulled back seconds later. When the graph has outgrown the
 * frame it has (nodes flying to their Real places in a third of a second),
 * the camera cuts again instead, so no part of it is out of view while an
 * ease catches up. The same goes for the free area, when a drawer opens or
 * closes over the Scene meanwhile.
 *
 * `waitForLimit` holds a frame the zoom-out limit would cut short while that
 * limit is still the Scene's as it was before the arrival (`awaitsLimit`):
 * the camera stays put for the frame or two the limit takes to grow, where it
 * would cut to a close-up inside the graph and then out again. As a function it
 * is asked only when the limit does hold the frame back, so the caller can count
 * its wait from then (`arrivalFraming.ts` counts rendered frames,
 * `zoomLimitFrames.ts`); a limit that really is smaller than the frame (a lone
 * node, a phone) is not `awaitsLimit` and is taken at once.
 *
 * Not an explicit Fit: it leaves the pending frame request that asks for it
 * in place, and it does not wait on the camera mode, which only holds back
 * fits nobody asked for; this one answers the person's own import or query.
 */
export const keepGraphInView = (
  shown: GraphFrame | null,
  { waitForLimit = false }: { waitForLimit?: boolean | (() => boolean) } = {}
): GraphFrame | null => {
  const store = useCameraControlsStore.getState();
  const controls = store.cameraControls ?? store.cameraControlsRef?.current ?? null;
  if (!controls) return shown;
  const frame = graphFrameFor(controls);
  if (!frame) return shown;
  if (frame.awaitsLimit && (typeof waitForLimit === "function" ? waitForLimit() : waitForLimit)) return shown;
  if (shown && isSameFrame(shown, frame)) return shown;
  // Outgrown: the graph now reaches past the free area in the frame the camera
  // has (the margin `FIT_FILL` leaves is used up), so easing would show it cut
  // off until the camera caught up.
  const outgrown = shown !== null && frame.distance * FIT_FILL > shown.distance;
  giveCameraFrame(controls, frame, {
    explicit: false,
    enableTransition: shown !== null && !outgrown && !prefersReducedMotion(),
  });
  return frame;
};

/**
 * Whether the camera is still on the frame a Fit last gave it (where its
 * transition ends): no person's move since, and not sent elsewhere by a frame
 * of a node or a result. Controls that cannot say (a test double) are taken
 * as on it.
 */
const stillOnLastFit = (controls: FitCameraControls): boolean => {
  if (!lastFitFrame || personMovedCameraSinceFit()) return false;
  if (typeof controls.getPosition !== "function" || typeof controls.getTarget !== "function") return true;
  const position = controls.getPosition(new Vector3(), true);
  const target = controls.getTarget(new Vector3(), true);
  const { center, distance, halfHeight } = lastFitFrame;
  const slack = SAME_FRAME_SHIFT * 2 * halfHeight;
  return (
    Math.hypot(target.x - center.x, target.y - center.y, target.z - center.z) <= slack &&
    Math.abs(position.distanceTo(target) - distance) <= SAME_FRAME_DISTANCE * distance
  );
};

/**
 * The Scene's box or what covers it changed (a Layout switch, a Panel opening
 * or closing, the window crossing to phone width): fits the graph again into
 * what is left, but only when the camera is still on the frame a Fit gave it.
 * A view the person framed by hand, or a frame on a node, is left alone.
 * Returns whether it moved the camera.
 */
export const refitIfStillFitted = (): boolean => {
  const store = useCameraControlsStore.getState();
  const controls = store.cameraControls ?? store.cameraControlsRef?.current ?? null;
  if (!controls || store.isUserGestureActive || !stillOnLastFit(controls)) return false;
  const frame = graphFrameFor(controls);
  if (!frame || frame.awaitsLimit) return false;
  giveCameraFrame(controls, frame, { explicit: false, enableTransition: !prefersReducedMotion() });
  return true;
};

/** Test hook: forgets the last Fit. */
export const resetLastFitForTests = (): void => {
  lastFitFrame = null;
  cameraMovesAtLastFit = 0;
};
