import type { MutableRefObject } from "react";
import { PerspectiveCamera, Vector3, Sphere, type Vector3Like } from "three";

import {
  clampToControlsDistance,
  frameIntoFreeArea,
  hasFramingInsets,
} from "@/features/scene/camera/freeAreaFraming";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import type { CameraDirectorApi, FramingInsets } from "@/shared/types/camera";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

export type { CameraDirectorApi };

type DirectorFactoryOptions = Readonly<{
  ratio?: number;
  /**
   * Reads `cameraControlsStore`'s monotonic `gestureGeneration` counter (fix
   * round 3, task 09 OPEN 1(b)) — injectable for tests. Defaults to the real
   * store.
   *
   * NOT a live "is a gesture active right now" boolean (round 2's approach,
   * since superseded): `camera-controls` resolves `fitToSphere`'s promise
   * only on its next `rest` event, which can fire well AFTER a drag's
   * `controlend` (the camera coasts, or damping delays `rest` further), or
   * a wheel gesture's cooldown has long since cleared. A live check at that
   * point reads back "not busy", as if nothing had happened, and the next
   * leg (the fit, zoom, `setOrbitPoint`) would run on top of the pose the
   * user just chose. Capturing this counter when the chain starts and
   * comparing it again before each later leg catches ANY gesture that
   * started during the chain's lifetime, whether or not it has since ended.
   */
  getGestureGeneration?: () => number;
}>;

/** Two focal x values this close are the same offset. */
const FOCAL_EPSILON = 1e-6;
/** Squared world distance between the current pose and its end under which the camera has settled. */
const MOVING_EPSILON_SQ = 1e-8;

export const createCameraDirector = (
  controlsRef: MutableRefObject<CameraControlsImpl | null>,
  options?: DirectorFactoryOptions
): CameraDirectorApi => {
  const getGestureGeneration =
    options?.getGestureGeneration ??
    (() => useCameraControlsStore.getState().gestureGeneration);
  const withControls = async (
    action: (controls: CameraControlsImpl) => Promise<unknown> | void
  ) => {
    const controls = controlsRef.current;
    if (!controls) return;
    await action(controls);
  };

  const defaultRatio = options?.ratio ?? 0.7;

  /**
   * Supersede token (fix round 1 finding 5; extended in rounds 2-4). Every
   * `focusAndFrameSphere` call captures its own generation, plus the
   * store's `gestureGeneration`, when it starts. Before EVERY leg after the
   * first (the fit, the orthographic zoom, and the tail `setOrbitPoint`/
   * `update`) it checks `shouldContinue()`: a newer focus call, an explicit `supersedeFocus()`
   * (the Fit button), or ANY user gesture that started since this chain
   * began means someone else now owns the camera, and this chain stops.
   *
   * No leg is exempt because it is "absolute". camera-controls stops a
   * running transition on `controlstart`, and each leg's promise only
   * resolves on the next `rest`, which comes after the user lets go. An
   * unguarded fit issued at that point moves the camera off the pose the
   * user just chose, and the orthographic `zoomTo(zoom * ratio)` is
   * RELATIVE, so it would also stack on top of a user wheel zoom. Only the
   * first leg (`setLookAt` inside `focusTargetWithControls`) runs unchecked, because
   * it is issued synchronously when the chain starts, so nothing can have
   * superseded it yet.
   */
  let focusGeneration = 0;
  /** `focusAndFrameSphere` chains between their first and last leg (`isMoving`). */
  let chainsInFlight = 0;
  /**
   * What `shiftFocalOffset` has added: the total, and the focal x it left
   * behind, so a later frame that set its own offset is told apart (`restoreFocalShift`).
   */
  let focalShift: { total: number; x: number } | null = null;
  /**
   * `fitToSphere` aimed at the part of the canvas the chrome leaves free
   * (#108): the same three moves camera-controls' own fit makes (`moveTo`
   * the centre, `dollyTo` a distance, `setFocalOffset`), in ONE transition,
   * with the distance scaled to the free area and a focal offset that lands
   * the centre in the middle of it (`freeAreaFraming.ts`). The orbit point
   * stays on the sphere's centre. Replaces task 09's second, post-fit
   * `truck` leg, which slid the camera sideways after the fit had landed.
   */
  const fitSphereIntoFreeArea = (
    controls: CameraControlsImpl,
    camera: PerspectiveCamera,
    sphere: Sphere,
    insets: FramingInsets,
    enableTransition: boolean,
    maxDistance = Number.POSITIVE_INFINITY
  ) => {
    const framed = frameIntoFreeArea({
      fitDistance: controls.getDistanceToFitSphere(sphere.radius),
      verticalFovDegrees: camera.getEffectiveFOV(),
      aspect: camera.aspect,
      insets,
      clampDistance: (distance) => clampToControlsDistance(controls, Math.min(distance, maxDistance)),
    });
    const { x, y, z } = sphere.center;
    return Promise.all([
      controls.moveTo(x, y, z, enableTransition),
      controls.dollyTo(framed.distance, enableTransition),
      controls.setFocalOffset(framed.focalOffset.x, framed.focalOffset.y, 0, enableTransition),
    ]);
  };
  const frameSphereWithControls = async (
    controls: CameraControlsImpl,
    sphere: Sphere,
    ratio: number,
    enableTransition: boolean,
    shouldContinue: () => boolean = () => true,
    insets?: FramingInsets,
    maxDistance?: number
  ) => {
    const camera = controls.camera;
    // camera-controls always drives the perspective camera here
    // (`CameraProvider`); the orthographic branch below is kept for a
    // controls instance built on an orthographic camera, which frames into
    // the whole canvas as before.
    if (hasFramingInsets(insets) && camera instanceof PerspectiveCamera) {
      await fitSphereIntoFreeArea(controls, camera, sphere, insets, enableTransition, maxDistance);
      return;
    }
    await controls.fitToSphere(sphere, enableTransition);
    if (maxDistance !== undefined && controls.distance > maxDistance) {
      if (!shouldContinue()) return;
      await controls.dollyTo(maxDistance, enableTransition);
    }
    if (controls.isOrthographicCamera() && ratio !== 1) {
      // Relative to the CURRENT zoom: must not run after a user wheel zoom
      // or a supersede, or it multiplies whatever zoom they left behind.
      if (!shouldContinue()) return;
      await controls.zoomTo(controls.camera.zoom * ratio, enableTransition);
    }
  };

  const focusTargetWithControls = async (
    controls: CameraControlsImpl,
    target: Vector3Like,
    enableTransition: boolean
  ) => {
    const pos = new Vector3();
    const tgt = new Vector3();
    controls.getPosition(pos, true);
    controls.getTarget(tgt, true);

    const offset = pos.sub(tgt);
    const nextTarget = target;
    const nextPos = new Vector3(nextTarget.x, nextTarget.y, nextTarget.z).add(offset);

    controls.setOrbitPoint(nextTarget.x, nextTarget.y, nextTarget.z);
    await controls.setLookAt(
      nextPos.x,
      nextPos.y,
      nextPos.z,
      nextTarget.x,
      nextTarget.y,
      nextTarget.z,
      enableTransition
    );
    controls.update(0);
  };

  return {
    setLookAt: (position, target, enableTransition) =>
      withControls((controls) => {
        const pos = position;
        const tgt = target;
        return controls.setLookAt(
          pos.x,
          pos.y,
          pos.z,
          tgt.x,
          tgt.y,
          tgt.z,
          enableTransition
        );
      }),
    setTarget: (target, enableTransition) =>
      withControls((controls) => {
        const tgt = target;
        return controls.setTarget(tgt.x, tgt.y, tgt.z, enableTransition);
      }),
    setOrbitPoint: (target) =>
      withControls((controls) => {
        const tgt = target;
        controls.setOrbitPoint(tgt.x, tgt.y, tgt.z);
        controls.update(0);
      }),
    rotateTo: (azimuthAngle, polarAngle, enableTransition) =>
      withControls((controls) =>
        controls.rotateTo(azimuthAngle, polarAngle, enableTransition)
      ),
    dollyTo: (distance, enableTransition) =>
      withControls((controls) => controls.dollyTo(distance, enableTransition)),
    zoomTo: (zoom, enableTransition) =>
      withControls((controls) => controls.zoomTo(zoom, enableTransition)),
    truck: (x, y, enableTransition) =>
      withControls((controls) => controls.truck(x, y, enableTransition)),
    fitToSphere: (sphere, enableTransition = true) =>
      withControls((controls) => controls.fitToSphere(sphere, enableTransition)),
    fitToBox: (box, enableTransition = true) =>
      withControls((controls) => controls.fitToBox(box, enableTransition)),
    focusTarget: (target, enableTransition = true) =>
      withControls((controls) =>
        focusTargetWithControls(controls, target, enableTransition)
      ),
    focusAndFrameSphere: (target, sphere, frameOptions) =>
      withControls(async (controls) => {
        chainsInFlight += 1;
        try {
          const myGeneration = ++focusGeneration;
          const gestureGenerationAtStart = getGestureGeneration();
          const ratio = frameOptions?.ratio ?? defaultRatio;
          const enableTransition = frameOptions?.enableTransition ?? true;
          // Checked before every leg after the first (see `focusGeneration`'s
          // doc above): a newer call, `supersedeFocus()`, or ANY gesture that
          // started since this chain began means this call must stop.
          const shouldContinue = () =>
            myGeneration === focusGeneration &&
            getGestureGeneration() === gestureGenerationAtStart;

          // Applied synchronously, before any async step, so the very first
          // fit isn't clamped by a stale (larger) minDistance —
          // `useCameraConstraints` only updates it on its own `useFrame`,
          // which can run AFTER `fitToSphere` already resolved (fix round 3
          // minor; especially under reduced motion, with no animation to buy
          // time for that next frame).
          if (frameOptions?.minDistanceOverride !== undefined) {
            controls.minDistance = frameOptions.minDistanceOverride;
          }

          await focusTargetWithControls(controls, target, enableTransition);
          if (!shouldContinue()) return;

          await frameSphereWithControls(
            controls,
            sphere,
            ratio,
            enableTransition,
            shouldContinue,
            frameOptions?.insets,
            frameOptions?.maxDistance
          );
          if (!shouldContinue()) return;

          const tgt = target;
          controls.setOrbitPoint(tgt.x, tgt.y, tgt.z);
          if (!shouldContinue()) return;

          controls.update(0);
        } finally {
          chainsInFlight -= 1;
        }
      }),
    frameBox: (box, frameOptions) =>
      withControls(async (controls) => {
        const sphere = box.getBoundingSphere(new Sphere());
        const ratio = frameOptions?.ratio ?? defaultRatio;
        await frameSphereWithControls(
          controls,
          sphere,
          ratio,
          frameOptions?.enableTransition ?? true
        );
      }),
    frameSphere: (sphere, frameOptions) =>
      withControls(async (controls) => {
        const ratio = frameOptions?.ratio ?? defaultRatio;
        await frameSphereWithControls(
          controls,
          sphere,
          ratio,
          frameOptions?.enableTransition ?? true
        );
      }),
    shiftFocalOffset: (dxWorld, enableTransition = true) =>
      withControls((controls) => {
        const current = controls.getFocalOffset(new Vector3(), true);
        const kept = focalShift && Math.abs(focalShift.x - current.x) < FOCAL_EPSILON ? focalShift.total : 0;
        focalShift = { total: kept + dxWorld, x: current.x + dxWorld };
        return controls.setFocalOffset(current.x + dxWorld, current.y, current.z, enableTransition);
      }),
    restoreFocalShift: (enableTransition = true) =>
      withControls((controls) => {
        const shift = focalShift;
        focalShift = null;
        if (!shift) return;
        const current = controls.getFocalOffset(new Vector3(), true);
        // A frame set its own offset since: it wins.
        if (Math.abs(current.x - shift.x) >= FOCAL_EPSILON) return;
        return controls.setFocalOffset(current.x - shift.total, current.y, current.z, enableTransition);
      }),
    isMoving: () => {
      if (chainsInFlight > 0) return true;
      const controls = controlsRef.current;
      if (!controls) return false;
      const now = new Vector3();
      const end = new Vector3();
      const apart = (read: (out: Vector3, end: boolean) => Vector3) =>
        read(now, false).distanceToSquared(read(end, true)) > MOVING_EPSILON_SQ;
      return (
        apart((out, atEnd) => controls.getPosition(out, atEnd)) ||
        apart((out, atEnd) => controls.getTarget(out, atEnd)) ||
        apart((out, atEnd) => controls.getFocalOffset(out, atEnd))
      );
    },
    supersedeFocus: () => {
      focusGeneration += 1;
    },
    getControls: () => controlsRef.current,
  };
};
