import CameraControls from "camera-controls";
import { Vector3, type Vector3Like } from "three";
import { describe, expect, it, vi } from "vitest";

import {
  MIN_LEASH_RADIUS,
  attachCameraPivotRules,
  isOnScreen,
  leashPivot,
  type PivotRuleControls,
  type PivotRuleDeps,
} from "./cameraPivotRules";

const ACTION = CameraControls.ACTION;
const v = (x: number, y = 0, z = 0) => ({ x, y, z });

describe("leashPivot", () => {
  const graph = { center: v(0), radius: 400 };

  it("leaves a pivot that is over the graph alone", () => {
    expect(leashPivot(v(300), graph)).toBeNull();
  });

  it("tolerates a pivot just past the outermost node", () => {
    expect(leashPivot(v(410), graph)).toBeNull();
  });

  it("pulls a pivot that drifted off the graph back to its edge, toward where it was", () => {
    const pulled = leashPivot(v(1000, 0, 0), graph)!;
    expect(pulled.x).toBeCloseTo(420, 6);
    expect(pulled.y).toBeCloseTo(0, 6);
  });

  it("gives a tiny scene (one node) a little room instead of pinning the pivot to it", () => {
    expect(leashPivot(v(MIN_LEASH_RADIUS - 1), { center: v(0), radius: 0 })).toBeNull();
    expect(leashPivot(v(MIN_LEASH_RADIUS * 3), { center: v(0), radius: 0 })!.x).toBeCloseTo(
      MIN_LEASH_RADIUS,
      6
    );
  });
});

describe("isOnScreen", () => {
  it("accepts points well inside the view and in front of the camera", () => {
    expect(isOnScreen({ x: 0.5, y: -0.5, z: 0.2 })).toBe(true);
  });

  it("rejects points at the edge, off screen, or behind the camera", () => {
    expect(isOnScreen({ x: 0.95, y: 0, z: 0 })).toBe(false);
    expect(isOnScreen({ x: 0, y: -1.4, z: 0 })).toBe(false);
    expect(isOnScreen({ x: 0, y: 0, z: 1.2 })).toBe(false);
    expect(isOnScreen(null)).toBe(false);
  });
});

/** A camera-controls stand-in with a real listener map. */
const makeControls = (target: Vector3Like = v(0)) => {
  const listeners = new Map<string, Set<() => void>>();
  const controls = {
    currentAction: ACTION.NONE as number,
    /** `true` while a transition is still animating; a plain object field
     *  here, but real camera-controls exposes the same thing as `active`. */
    active: false,
    target: new Vector3(target.x, target.y, target.z),
    moveTo: vi.fn(),
    setOrbitPoint: vi.fn(),
    getTarget(out: Vector3) {
      return out.copy(this.target);
    },
    addEventListener: (type: string, listener: () => void) => {
      (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(listener);
    },
    removeEventListener: (type: string, listener: () => void) => {
      listeners.get(type)?.delete(listener);
    },
    /** A pointerdown: fires `controlstart` only, exactly like a click that
     *  never moves (camera-controls dispatches this unconditionally). */
    start(action: number) {
      this.currentAction = action;
      for (const listener of listeners.get("controlstart") ?? []) listener();
    },
    /** A real pointer-move within the current bracket: fires `control`,
     *  which a zero-movement click never does. Call after `start()` to
     *  simulate an actual drag rather than a click. */
    move() {
      for (const listener of listeners.get("control") ?? []) listener();
    },
  };
  return controls as typeof controls & PivotRuleControls;
};

const makeDeps = (overrides: Partial<PivotRuleDeps> = {}) => {
  const gestureListeners = new Set<(active: boolean) => void>();
  const deps: PivotRuleDeps = {
    getSelectionCentroid: () => null,
    getGraphSphere: () => ({ center: v(0), radius: 400 }),
    projectToNdc: () => ({ x: 0.2, y: 0.1, z: 0.5 }),
    prefersReducedMotion: () => false,
    subscribeGestureActive: (listener) => {
      gestureListeners.add(listener);
      return () => gestureListeners.delete(listener);
    },
    ...overrides,
  };
  const endGesture = () => {
    for (const listener of gestureListeners) listener(true);
    for (const listener of gestureListeners) listener(false);
  };
  return { deps, endGesture, gestureListeners };
};

describe("attachCameraPivotRules", () => {
  // #127: `controlstart` fires on every pointerdown, including a plain click
  // that never becomes a drag (camera-controls' `startDragging` dispatches it
  // unconditionally). With a selection already on screen elsewhere, that made
  // clicking ANY node visibly recentre the view via `moveTo`/`setTarget`
  // before the click was even known to be a click. `setOrbitPoint` re-anchors
  // the orbit pivot for the NEXT real orbit without moving the rendered view
  // at all (#92), so a plain click can never reframe.
  it("an orbit start with a selection on screen re-anchors the pivot WITHOUT moving the view", () => {
    const controls = makeControls(v(0));
    const { deps } = makeDeps({ getSelectionCentroid: () => v(120, 40, -10) });
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.ROTATE);

    expect(controls.setOrbitPoint).toHaveBeenCalledWith(120, 40, -10);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("a touch orbit counts too", () => {
    const controls = makeControls(v(0));
    const { deps } = makeDeps({ getSelectionCentroid: () => v(120, 40, -10) });
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.TOUCH_ROTATE);

    expect(controls.setOrbitPoint).toHaveBeenCalledTimes(1);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("re-anchors on the selection the same way regardless of reduced motion (setOrbitPoint never animates or moves the view)", () => {
    const controls = makeControls(v(0));
    const { deps } = makeDeps({
      getSelectionCentroid: () => v(120, 40, -10),
      prefersReducedMotion: () => true,
    });
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.ROTATE);

    expect(controls.setOrbitPoint).toHaveBeenCalledWith(120, 40, -10);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("a selection near the edge of the view (but still on screen) re-anchors without moving the view", () => {
    const controls = makeControls(v(0));
    const { deps } = makeDeps({
      getSelectionCentroid: () => v(800, 10, 0),
      projectToNdc: () => ({ x: 0.89, y: 0, z: 0.5 }),
    });
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.ROTATE);

    expect(controls.setOrbitPoint).toHaveBeenCalledWith(800, 10, 0);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("a multi-node (shift-click/marquee) selection centroid also only re-anchors, never moves the view", () => {
    const controls = makeControls(v(0));
    // Stands in for `selectionCentroid()` averaging several selected nodes.
    const { deps } = makeDeps({ getSelectionCentroid: () => v(60, 20, -5) });
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.ROTATE);

    expect(controls.setOrbitPoint).toHaveBeenCalledWith(60, 20, -5);
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("ignores a selection that is off screen (the view never flies away on its own)", () => {
    const controls = makeControls(v(0));
    const { deps } = makeDeps({
      getSelectionCentroid: () => v(5000),
      projectToNdc: () => ({ x: 3, y: 0, z: 0.5 }),
    });
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.ROTATE);

    expect(controls.moveTo).not.toHaveBeenCalled();
    expect(controls.setOrbitPoint).not.toHaveBeenCalled();
  });

  it("a plain click that reselects the SAME node it's already pivoting on does nothing (below the same-point epsilon)", () => {
    const controls = makeControls(v(120, 40, -10));
    const { deps } = makeDeps({ getSelectionCentroid: () => v(120, 40, -10) });
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.ROTATE);

    expect(controls.setOrbitPoint).not.toHaveBeenCalled();
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  // Round 1 review Minor 1 (#127): `setOrbitPoint`'s own doc says it "SHOULD
  // NOT RUN DURING ANIMATIONS" — it fixes positions immediately from the
  // camera's current pose, so calling it while a prior glide is still
  // in-flight would bake in a still-interpolating pose.
  it("skips the selection re-anchor while a transition is still animating", () => {
    const controls = makeControls(v(0));
    controls.active = true;
    const { deps } = makeDeps({ getSelectionCentroid: () => v(120, 40, -10) });
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.ROTATE);

    expect(controls.setOrbitPoint).not.toHaveBeenCalled();
    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("a pan or zoom never re-pivots on the selection", () => {
    const controls = makeControls(v(0));
    const { deps } = makeDeps({ getSelectionCentroid: () => v(120, 40, -10) });
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.TRUCK);
    controls.start(ACTION.DOLLY);

    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("a REAL orbit drag (movement confirmed) that starts with the pivot off the graph pivots back on the graph", () => {
    const controls = makeControls(v(0, 1000, 0));
    const { deps } = makeDeps();
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.ROTATE);
    controls.move();

    const [x, y, z, transition] = controls.moveTo.mock.calls[0];
    expect([x, y, z].map((n: number) => Math.round(n))).toEqual([0, 420, 0]);
    expect(transition).toBe(true);
  });

  // Round 1 review, Critical (#127): `controlstart` fires on every
  // pointerdown regardless of movement, so without gating on a real `control`
  // event, THIS was the residual path that reproduced "clicking a node moves
  // the camera" under a different precondition (no selection, pivot already
  // off-leash after a zoom-out or a deselect) — reachable on the very first
  // click of a session.
  it("a zero-movement click with no selection and the pivot off-leash leaves the camera exactly where it was", () => {
    const controls = makeControls(v(0, 1000, 0));
    const { deps } = makeDeps();
    attachCameraPivotRules(controls, deps);

    controls.start(ACTION.ROTATE);
    // No controls.move(): this click never became a drag.

    expect(controls.moveTo).not.toHaveBeenCalled();
    expect(controls.target).toEqual(new Vector3(0, 1000, 0));
  });

  it("lands a drifted pivot on the nearest node when node positions are available (a real pan/zoom, not a click)", () => {
    const controls = makeControls(v(0));
    const nearest = vi.fn(() => v(-380, 20, 5));
    const { deps, endGesture } = makeDeps({ getNearestNodePosition: nearest });
    attachCameraPivotRules(controls, deps);

    controls.target.set(-900, 0, 0);
    controls.start(ACTION.TRUCK);
    controls.move();
    endGesture();

    expect(nearest).toHaveBeenCalledTimes(1);
    expect(controls.moveTo).toHaveBeenCalledWith(-380, 20, 5, true);
  });

  it("after a REAL pan or zoom leaves the pivot off the graph, recentres it gently (#92 kept)", () => {
    const controls = makeControls(v(0));
    const { deps, endGesture } = makeDeps();
    attachCameraPivotRules(controls, deps);

    controls.target.set(-900, 0, 0);
    controls.start(ACTION.TRUCK);
    controls.move();
    endGesture();

    const [x, y, z, transition] = controls.moveTo.mock.calls[0];
    expect([x, y, z].map((n: number) => Math.round(n))).toEqual([-420, 0, 0]);
    expect(transition).toBe(true);
  });

  // Round 1 review, Critical (#127): `controlend` is just as unconditional on
  // pointerup as `controlstart` is on pointerdown, so `isUserGestureActive`
  // flips true then straight back to false on a zero-movement click too —
  // this is the SECOND reachable path for the same residual (no selection,
  // pivot off-leash, e.g. the first click after zooming out).
  it("a zero-movement click (gesture active then inactive, no real movement) never recentres, even with the pivot off-leash", () => {
    const controls = makeControls(v(0));
    const { deps, endGesture } = makeDeps();
    attachCameraPivotRules(controls, deps);

    controls.target.set(-900, 0, 0);
    // A click still toggles `isUserGestureActive` true->false (controlend is
    // unconditional too), but never fires `control` — no real movement.
    endGesture();

    expect(controls.moveTo).not.toHaveBeenCalled();
    expect(controls.target).toEqual(new Vector3(-900, 0, 0));
  });

  it("leaves a pivot that stays over the graph exactly where the user put it", () => {
    const controls = makeControls(v(0));
    const { deps, endGesture } = makeDeps();
    attachCameraPivotRules(controls, deps);

    controls.target.set(250, -100, 30);
    endGesture();
    controls.start(ACTION.ROTATE);

    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("does nothing in an empty scene", () => {
    const controls = makeControls(v(5000));
    const { deps, endGesture } = makeDeps({ getGraphSphere: () => null });
    attachCameraPivotRules(controls, deps);

    endGesture();
    controls.start(ACTION.ROTATE);

    expect(controls.moveTo).not.toHaveBeenCalled();
  });

  it("detaches cleanly", () => {
    const controls = makeControls(v(0));
    const { deps, endGesture, gestureListeners } = makeDeps({
      getSelectionCentroid: () => v(120, 40, -10),
    });
    const detach = attachCameraPivotRules(controls, deps);
    detach();

    controls.target.set(-900, 0, 0);
    endGesture();
    controls.start(ACTION.ROTATE);
    controls.move();

    expect(controls.moveTo).not.toHaveBeenCalled();
    expect(controls.setOrbitPoint).not.toHaveBeenCalled();
    expect(gestureListeners.size).toBe(0);
  });
});
