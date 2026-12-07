import type { Box3, Sphere, Vector3Like } from "three";

import type { CameraControlsImpl } from "@/shared/types/cameraControls";

/**
 * How much of each canvas edge the scene chrome covers, as fractions (0..1)
 * of the canvas width (left, right) or height (top, bottom). All zero means
 * nothing covers it. Camera framing centres into what is left (#108; see
 * `features/scene/camera/freeAreaFraming.ts`).
 */
export interface FramingInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export type CameraDirectorApi = Readonly<{
  setLookAt: (
    position: Vector3Like,
    target: Vector3Like,
    enableTransition?: boolean
  ) => Promise<void>;
  setTarget: (target: Vector3Like, enableTransition?: boolean) => Promise<void>;
  setOrbitPoint: (target: Vector3Like) => Promise<void>;
  rotateTo: (azimuthAngle: number, polarAngle: number, enableTransition?: boolean) => Promise<void>;
  dollyTo: (distance: number, enableTransition?: boolean) => Promise<void>;
  zoomTo: (zoom: number, enableTransition?: boolean) => Promise<void>;
  truck: (x: number, y: number, enableTransition?: boolean) => Promise<void>;
  /**
   * Slides the view sideways by `dxWorld` (world units along the camera's right
   * axis; positive moves the scene left on screen) through the focal offset,
   * so the orbit target stays where it is (the Inspector clearing the node it
   * inspects, audit F8). Shifts add up until `restoreFocalShift`.
   */
  shiftFocalOffset: (dxWorld: number, enableTransition?: boolean) => Promise<void>;
  /**
   * Takes back what `shiftFocalOffset` added. Does nothing if a frame has set
   * its own focal offset since: that frame wins.
   */
  restoreFocalShift: (enableTransition?: boolean) => Promise<void>;
  /**
   * True while the camera is travelling to a pose (a fly-to, a fit, a focus
   * chain, damping after a drag), so a caller that reads the camera should wait.
   */
  isMoving: () => boolean;
  fitToSphere: (sphere: Sphere, enableTransition?: boolean) => Promise<void>;
  fitToBox: (box: Box3, enableTransition?: boolean) => Promise<void>;
  focusTarget: (target: Vector3Like, enableTransition?: boolean) => Promise<void>;
  focusAndFrameSphere: (
    target: Vector3Like,
    sphere: Sphere,
    options?: {
      ratio?: number;
      enableTransition?: boolean;
      /**
       * What the scene chrome covers (#108, replaces task 09's fixed
       * right-dock fraction). The fit lands the sphere centred in the free
       * area, sized to it, in the same move. Missing or all zero frames into
       * the whole canvas, exactly as before.
       */
      insets?: FramingInsets;
      /**
       * Applied to `controls.minDistance` SYNCHRONOUSLY, before `fitToSphere`
       * (task 09 fix round 3 minor). `useCameraConstraints` only updates
       * `minDistance` on its own `useFrame`, which can run AFTER `fitToSphere`
       * already resolved — especially under reduced motion, where there's no
       * animation to buy time for that next frame. Without this, the very
       * first region/node focus after a wider `orbitTarget` can still be
       * clamped by the STALE (larger) `minDistance`.
       */
      minDistanceOverride?: number;
      /**
       * The farthest the frame may stand from its target. A double-click on a
       * node passes the current distance, so the camera comes in on the node
       * and never backs off from it.
       */
      maxDistance?: number;
    }
  ) => Promise<void>;
  frameBox: (
    box: Box3,
    options?: { ratio?: number; enableTransition?: boolean }
  ) => Promise<void>;
  frameSphere: (
    sphere: Sphere,
    options?: { ratio?: number; enableTransition?: boolean }
  ) => Promise<void>;
  /**
   * Stops every in-flight `focusAndFrameSphere` chain before its next leg
   * (task 09 fix round 4). For a camera move that does not go through the
   * director but must still win over a programmatic frame that is
   * mid-animation: an explicit Fit (`fitCameraToGraph`). Chains started
   * afterwards are unaffected.
   */
  supersedeFocus: () => void;
  getControls: () => CameraControlsImpl | null;
}>;
