import type { MutableRefObject } from "react";
import type { Vector3Like } from "three";
import { create } from "zustand";

import { setWith, setWithout } from "@/shared/lib/setOperations";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

export interface OrbitTarget {
  kind: "node" | "canvas" | "custom" | "region";
  nodeId?: string | null;
  position: Vector3Like;
  /**
   * For `kind: "region"` (task 09 fix round 2): the framed sphere's radius,
   * so `useCameraConstraints` can relax `minDistance` for a multi-node
   * focus the same way it already does for a single node, without that
   * relaxation depending on the whole-graph radius. Unused by other kinds.
   */
  radius?: number;
}

export type CameraMode = "manual" | "nudge";

export type FollowTarget =
  | { type: "centroid" }
  | { type: "node"; id: string }
  | { type: "point"; position: Vector3Like };

interface CameraControlsStoreState {
  cameraControlsRef: MutableRefObject<CameraControlsImpl | null> | null;
  /** Direct camera controls instance (for SemanticCameraManager) */
  cameraControls: CameraControlsImpl | null;
  /** True when camera controls are enabled (not locked) */
  cameraControlsEnabled: boolean;
  /** Reason-based locks that disable camera controls while held */
  cameraLocks: Set<string>;
  /** True when the camera is actively being manipulated / converging (also
   * true during a purely programmatic transition in "manual" mode — see
   * `isUserGestureActive` for the narrower "is the USER touching the
   * camera" signal task 09's auto-framing needs). */
  cameraControlsActive: boolean;
  /**
   * True only while a REAL user gesture (drag orbit/pan/dolly, or a wheel
   * tick within its cooldown) is live — set by
   * `attachUserGestureTracking`/`CameraProvider.tsx`. Unlike
   * `cameraControlsActive`, this is never true for a purely programmatic
   * camera transition (fix round 2, task 09 finding 1).
   */
  isUserGestureActive: boolean;
  /**
   * Monotonically increasing; bumped once per NEW user gesture START (fix
   * round 3, task 09 OPEN 1(b)). A live boolean like `isUserGestureActive`
   * can read back false by the time an async chain gets around to checking
   * it, even though a gesture DID start and end in between. Consumers
   * capture this count when they start waiting and compare it again later:
   * `cameraDirector.ts` before each leg of a `focusAndFrameSphere` chain,
   * `frameNodeSetWhenReady.ts` at every poll and at settle time. Any gesture
   * that started in between stops them, not just one still live at check
   * time.
   *
   * The STORE owns the count (fix round 4): a tracker only asks for a bump.
   * `CameraProvider.tsx` re-attaches its tracker on every cameraMode toggle,
   * and a count kept inside the tracker restarted at 0, so the store went
   * N -> 1 and an earlier capture of N could never match again (or, worse,
   * a later capture could match a stale value).
   */
  gestureGeneration: number;
  /**
   * Monotonically increasing; bumped once per gesture in which the person
   * actually moved the camera (#206): a drag that orbited, panned or dollied,
   * or a wheel zoom. A click on the canvas bumps `gestureGeneration` (it
   * opens a camera-controls gesture) but not this. `fitCameraToGraph.ts`
   * compares it with its value at the last Fit to tell whether the camera is
   * still where the app put it.
   */
  cameraMoveGeneration: number;
  /**
   * True while the camera follows a graph that has just arrived and is still
   * settling (#206, `arrivalFraming.ts`). `CameraProvider` does not raise
   * `cameraControlsActive` for the camera's own movement while this is set,
   * as it does not in "nudge" mode: hover, selection and node drags stay
   * available while the camera keeps the unfolding layout in view.
   */
  followingArrival: boolean;
  /** Manual vs nudge camera mode (global toggle). */
  cameraMode: CameraMode;

  /** Current follow target for nudge mode */
  followTarget: FollowTarget | null;

  /** Current orbit center target (used for "orbit around node"). */
  orbitTarget: OrbitTarget | null;

  setCameraControlsRef: (ref: MutableRefObject<CameraControlsImpl | null> | null) => void;
  setCameraControls: (manager: CameraControlsImpl | null) => void;
  setCameraControlsActive: (active: boolean) => void;
  setUserGestureActive: (active: boolean) => void;
  bumpGestureGeneration: () => void;
  bumpCameraMoveGeneration: () => void;
  setFollowingArrival: (following: boolean) => void;
  setCameraMode: (mode: CameraMode) => void;
  setFollowTarget: (target: FollowTarget | null) => void;
  setOrbitTarget: (target: OrbitTarget | null) => void;
  requestCameraLock: (reason: string) => void;
  releaseCameraLock: (reason: string) => void;
}

export const useCameraControlsStore = create<CameraControlsStoreState>((set) => ({
  cameraControlsRef: null,
  cameraControls: null,
  cameraControlsEnabled: true,
  cameraLocks: new Set<string>(),
  cameraControlsActive: false,
  isUserGestureActive: false,
  gestureGeneration: 0,
  cameraMoveGeneration: 0,
  followingArrival: false,
  cameraMode: "manual",
  followTarget: null,
  orbitTarget: null,

  setCameraControlsRef: (ref) =>
    set((state) => {
      if (ref?.current) {
        ref.current.enabled = state.cameraControlsEnabled;
      }
      return { cameraControlsRef: ref };
    }),

  setCameraControls: (manager) =>
    set((state) => {
      if (manager) {
        manager.enabled = state.cameraControlsEnabled;
      }
      return { cameraControls: manager };
    }),

  setCameraControlsActive: (active) =>
    set((state) => ({
      cameraControlsActive: state.cameraControlsEnabled ? active : false,
    })),
  setUserGestureActive: (active) =>
    set((state) => ({
      isUserGestureActive: state.cameraControlsEnabled ? active : false,
    })),
  // Deliberately NOT gated on cameraControlsEnabled: this is a monotonic
  // count meant to be compared, never read as an on/off state, so a lock
  // toggling doesn't need to reset or suppress it.
  bumpGestureGeneration: () =>
    set((state) => ({ gestureGeneration: state.gestureGeneration + 1 })),
  bumpCameraMoveGeneration: () =>
    set((state) => ({ cameraMoveGeneration: state.cameraMoveGeneration + 1 })),
  setFollowingArrival: (following) =>
    set((state) => (state.followingArrival === following ? state : { followingArrival: following })),

  setCameraMode: (mode) => set({ cameraMode: mode }),
  setFollowTarget: (target) => set({ followTarget: target }),
  setOrbitTarget: (target) => set({ orbitTarget: target }),

  requestCameraLock: (reason) =>
    set((state) => {
      if (state.cameraLocks.has(reason)) {
        return state;
      }
      const cameraLocks = setWith(state.cameraLocks, reason);
      const cameraControlsEnabled = cameraLocks.size === 0;
      if (state.cameraControlsRef?.current) {
        state.cameraControlsRef.current.enabled = cameraControlsEnabled;
      }
      if (state.cameraControls) {
        state.cameraControls.enabled = cameraControlsEnabled;
      }
      return {
        cameraLocks,
        cameraControlsEnabled,
        cameraControlsActive: cameraControlsEnabled ? state.cameraControlsActive : false,
        isUserGestureActive: cameraControlsEnabled ? state.isUserGestureActive : false,
      };
    }),

  releaseCameraLock: (reason) =>
    set((state) => {
      if (!state.cameraLocks.has(reason)) {
        return state;
      }
      const cameraLocks = setWithout(state.cameraLocks, reason);
      const cameraControlsEnabled = cameraLocks.size === 0;
      if (state.cameraControlsRef?.current) {
        state.cameraControlsRef.current.enabled = cameraControlsEnabled;
      }
      if (state.cameraControls) {
        state.cameraControls.enabled = cameraControlsEnabled;
      }
      return { cameraLocks, cameraControlsEnabled };
    }),
}));
