import CameraControls from "camera-controls";
import { Vector3, type Vector3Like } from "three";

import { FRAMING_RADIUS_FLOOR } from "@/features/scene/camera/framingRadius";

/**
 * Where the camera orbits (camera-controls' target, the "pivot").
 *
 * The pivot is always the point at the centre of the view, so orbiting
 * already turns around what you are looking at. Fit and result frames set it
 * to the framed centroid, and double-click sets it to a node. These rules add:
 * - with a selection on screen, an orbit pivots on the selection, which glides
 *   to the centre as the orbit begins;
 * - the pivot never stays far outside the graph. Zoom-to-cursor over empty
 *   space and panning drag it along; once the gesture ends, or when an orbit
 *   starts, it glides back onto the nearest node, so an orbit never swings the
 *   graph around a point in empty space and a deep zoom never lands on a
 *   blank screen.
 */

/** A pivot farther than this many graph radii (centroid to the outermost
 *  node) from the centroid is pulled back; anywhere over the graph, out to
 *  just past its outermost node, stays where the user put it. */
export const PIVOT_LEASH_FACTOR = 1.05;

/** A tiny scene (one node, radius 0) still leaves this much room, instead of
 *  pinning the pivot to the node. Shared with the minimum framing radius
 *  (`framingRadius.ts`'s `FRAMING_RADIUS_FLOOR`) so the two can never drift
 *  into different values: both exist for the same reason, giving a near-empty
 *  scene room around the one thing in it. */
export const MIN_LEASH_RADIUS = FRAMING_RADIUS_FLOOR;

/** Only a selection comfortably inside the view re-pivots an orbit, so the
 *  view never flies off to a selection the user has panned away from. */
export const ON_SCREEN_NDC = 0.9;

export interface GraphSphere {
  /** The graph's centroid (mean node position). */
  center: Vector3Like;
  /** Distance from the centroid to the outermost node. */
  radius: number;
}

/**
 * Null when `pivot` is within the leash (the graph's sphere, at least
 * `MIN_LEASH_RADIUS`); otherwise the point on the leash nearest to it (the
 * fallback when no node position is available to land on).
 */
export const leashPivot = (
  pivot: Vector3Like,
  sphere: GraphSphere,
  factor: number = PIVOT_LEASH_FACTOR
): Vector3Like | null => {
  const reach = Math.max(sphere.radius * factor, MIN_LEASH_RADIUS);
  const dx = pivot.x - sphere.center.x;
  const dy = pivot.y - sphere.center.y;
  const dz = pivot.z - sphere.center.z;
  const distance = Math.hypot(dx, dy, dz);
  if (!(distance > reach)) return null;
  const scale = reach / distance;
  return {
    x: sphere.center.x + dx * scale,
    y: sphere.center.y + dy * scale,
    z: sphere.center.z + dz * scale,
  };
};

/** True for a projected point (normalized device coordinates) comfortably
 *  inside the view and in front of the camera. */
export const isOnScreen = (ndc: Vector3Like | null): boolean =>
  ndc !== null &&
  Math.abs(ndc.x) <= ON_SCREEN_NDC &&
  Math.abs(ndc.y) <= ON_SCREEN_NDC &&
  ndc.z >= -1 &&
  ndc.z <= 1;

/** The slice of camera-controls these rules use. */
export interface PivotRuleControls {
  readonly currentAction: number;
  /**
   * `true` while a transition (e.g. an in-flight `moveTo` glide) is still
   * animating (camera-controls: "Returns true if the controls are active
   * updating"). `setOrbitPoint` "SHOULD NOT RUN DURING ANIMATIONS" per its
   * own doc — it fixes positions immediately from the camera's CURRENT pose,
   * so calling it mid-glide would bake in a still-interpolating pose. Round-1
   * review Minor 1 (#127): skip the re-anchor rather than fight an animation
   * in flight; the next click re-anchors normally once it settles.
   */
  readonly active: boolean;
  getTarget: (out: Vector3) => Vector3;
  moveTo: (x: number, y: number, z: number, enableTransition?: boolean) => unknown;
  /**
   * Re-anchors the orbit pivot without moving the rendered view: it
   * compensates with focal offset so the camera's position and what's on
   * screen stay pixel-identical (see `camera-controls`' own doc: "Set orbit
   * point without moving the camera"). This is what `onControlStart` below
   * must use for #92 (issue #127) — `moveTo`/`setTarget` visibly pan the
   * camera, which is exactly the reframe a plain click must never cause.
   */
  setOrbitPoint: (x: number, y: number, z: number) => unknown;
  addEventListener: (type: "controlstart" | "control", listener: () => void) => void;
  removeEventListener: (type: "controlstart" | "control", listener: () => void) => void;
}

export interface PivotRuleDeps {
  /** Centroid of the selected nodes' live positions, or null with no selection. */
  getSelectionCentroid: () => Vector3Like | null;
  /** The graph's centroid and outermost-node radius from live positions,
   *  or null for an empty scene. */
  getGraphSphere: () => GraphSphere | null;
  /** The live position of the node nearest to `point`, where a pivot that
   *  drifted off the graph lands; optional (falls back to the leash edge). */
  getNearestNodePosition?: (point: Vector3Like) => Vector3Like | null;
  /** A world point in the rendered camera's normalized device coordinates. */
  projectToNdc: (point: Vector3Like) => Vector3Like | null;
  prefersReducedMotion: () => boolean;
  /** Called with the user-gesture flag (`isUserGestureActive`) as it changes. */
  subscribeGestureActive: (listener: (active: boolean) => void) => () => void;
}

/**
 * `CameraControls.ACTION.ROTATE` (`0b1`) and `.TOUCH_ROTATE` (`0b1000000`):
 * the bit values `currentAction` is compared against below. This module
 * imports `camera-controls` directly (`packages/web/package.json` pins
 * `^3.1.2`), but the runtime instance these rules attach to
 * (`useCameraPivotRules.ts`'s `controlsRef`) is created by
 * `@react-three/drei`, which bundles its OWN `camera-controls` (2.10.1 today,
 * per `pnpm-lock.yaml`). The two versions' `ACTION` enum values are
 * numerically identical today, so this import's bits match the runtime
 * instance's, but nothing pins that: a future bump of either package could
 * silently desync them, and the pivot rule would stop firing on orbit with no
 * type error and no test failure (the tests exercise a hand-built controls
 * mock, not drei's real instance). If that ever needs re-checking, compare
 * this file's two literal bits against the installed
 * camera-controls.module.js (under node_modules, the version drei actually
 * bundles) for its `ACTION` enum.
 */
const ORBIT_ACTIONS = CameraControls.ACTION.ROTATE | CameraControls.ACTION.TOUCH_ROTATE;
/** Below this the selection already is the pivot; don't nudge the camera. */
const SAME_POINT_EPSILON = 1e-3;

/**
 * Wires the pivot rules onto camera-controls. The graph-leash correction
 * (`recentreOnGraph`) is a `moveTo`, which slides the pivot and the camera
 * together: the orbit radius (and so, in the orthographic lens, the zoom
 * level) never changes. It glides with camera-controls' own smoothing, or
 * jumps under prefers-reduced-motion.
 *
 * The selection re-pivot (#92) is a `setOrbitPoint` instead (issue #127):
 * `camera-controls` dispatches `controlstart` on every pointerdown,
 * including a plain click that never becomes a drag — a `moveTo` there would
 * visibly recentre the view on the old selection the instant ANY node is
 * clicked, before the click's own selection is even known. `setOrbitPoint`
 * re-anchors the orbit target for the NEXT real orbit without moving the
 * rendered view at all, so a click can never reframe.
 *
 * Round 1 review (#127): `controlend` is JUST as unconditional on pointerup
 * as `controlstart` is on pointerdown, so the graph-leash correction
 * (`recentreOnGraph`) was ALSO reachable by a zero-movement click — from
 * `onControlStart`'s no-selection fallback (fires at mousedown) and from the
 * gesture-active-ended listener below (fires at mouseup once `controlend`
 * flips `isUserGestureActive` back off), whenever the pivot had already
 * drifted off the graph's leash (e.g. after zooming out) and no selection was
 * on screen to re-pivot on instead. Both are now gated on `movedSinceStart`,
 * set from `control` — a real pointer-move event a static click never fires
 * (the same signal `userGestureTracking.ts` uses to tell a real drag from a
 * click on this exact controls instance). `movedSinceStart` is set for ANY
 * gesture (pan/zoom/orbit) so a real pan or zoom still recentres once it
 * ends; the no-selection orbit-start recentre additionally stays scoped to
 * orbit actions only, deferred from `controlstart` to the first `control`
 * that confirms it, so a plain click's mousedown alone never fires it.
 *
 * Returns a detach function.
 */
export const attachCameraPivotRules = (
  controls: PivotRuleControls,
  deps: PivotRuleDeps
): (() => void) => {
  const target = new Vector3();
  let movedSinceStart = false;
  /** Set at `controlstart` when this bracket is an orbit with no on-screen
   *  selection; consumed (and cleared) on the first confirmed `control`. */
  let deferredLeashRecentre = false;

  const moveTo = (point: Vector3Like) => {
    void controls.moveTo(point.x, point.y, point.z, !deps.prefersReducedMotion());
  };

  const recentreOnGraph = () => {
    const sphere = deps.getGraphSphere();
    if (!sphere) return;
    const pivot = controls.getTarget(target);
    const leashed = leashPivot(pivot, sphere);
    if (!leashed) return;
    moveTo(deps.getNearestNodePosition?.(pivot) ?? leashed);
  };

  const onControlStart = () => {
    movedSinceStart = false;
    deferredLeashRecentre = false;
    if ((controls.currentAction & ORBIT_ACTIONS) === 0) return;
    const selection = deps.getSelectionCentroid();
    if (selection && isOnScreen(deps.projectToNdc(selection))) {
      const pivot = controls.getTarget(target);
      const offset = Math.hypot(
        selection.x - pivot.x,
        selection.y - pivot.y,
        selection.z - pivot.z
      );
      // `setOrbitPoint`, not `moveTo`: see the docstrings above (#127/#92).
      // Minor 1 (round 1 review): its own doc says it "SHOULD NOT RUN DURING
      // ANIMATIONS" — skip while a prior glide is still in flight rather than
      // bake in a still-interpolating pose; the next click re-anchors once it
      // settles.
      if (offset > SAME_POINT_EPSILON && !controls.active) {
        controls.setOrbitPoint(selection.x, selection.y, selection.z);
      }
      return;
    }
    // Do NOT recentre yet: `controlstart` fires on every pointerdown,
    // including a click that never becomes a drag. Wait for `onControl` to
    // confirm real movement first (#127 round 1).
    deferredLeashRecentre = true;
  };

  const onControl = () => {
    const isFirstMovement = !movedSinceStart;
    // ANY real movement counts here, regardless of gesture type, so a real
    // pan or zoom (never an orbit action) still arms the gesture-end
    // recentre below.
    movedSinceStart = true;
    if (!isFirstMovement || !deferredLeashRecentre) return;
    deferredLeashRecentre = false;
    recentreOnGraph();
  };

  let wasActive = false;
  const unsubscribe = deps.subscribeGestureActive((active) => {
    // Round 1 (#127): `controlend` is unconditional on pointerup too, so a
    // zero-movement click flips `isUserGestureActive` true then straight back
    // to false. Only a gesture that actually moved the pointer may recentre.
    if (wasActive && !active && movedSinceStart) recentreOnGraph();
    wasActive = active;
  });

  controls.addEventListener("controlstart", onControlStart);
  controls.addEventListener("control", onControl);
  return () => {
    controls.removeEventListener("controlstart", onControlStart);
    controls.removeEventListener("control", onControl);
    unsubscribe();
  };
};
