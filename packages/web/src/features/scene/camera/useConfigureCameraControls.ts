import { useThree } from "@react-three/fiber";
import CameraControls from "camera-controls";
import { useEffect } from "react";

import {
  readTargetAngles,
  resolveRotationClamp,
} from "@/features/scene/camera/cameraProjectionFrame";
import { usePointerCapability } from "@/shared/hooks/usePointerCapability";
import { useSimulationDimensionality, useSimulationCameraProjection } from "@/shared/store/simulationConfigStore";
import { type CameraControlsImpl, enhanceCameraControls } from "@/shared/types/cameraControls";

/**
 * Dolly speed per wheel tick. camera-controls scales the distance by
 * 0.95^(10 * speed) per notch, so 0.6 (the old pointer value) took the camera
 * from the whole graph to about a dozen nodes in 5 notches (0.735^5 = 0.21 of
 * the distance); 0.3 takes 10 (0.857^10 = 0.21), half the step. Pointer only.
 */
export const WHEEL_DOLLY_SPEED = 0.3;
/** Pinch dolly speed on touch: unchanged, so touch zoom keeps today's mapping. */
export const TOUCH_DOLLY_SPEED = 0.6;
/**
 * Orbit speed per dragged pixel, both axes: theta = 2 PI * speed * dx / canvas
 * height. 0.9 turned the graph about a quarter turn for a 140 px drag; 0.45
 * turns it about an eighth. Pointer only.
 */
export const POINTER_ROTATE_SPEED = 0.45;
/** One-finger orbit on touch: unchanged. */
export const TOUCH_ROTATE_SPEED = 0.9;

interface ConfigureCameraControlsOptions {
  minZoom?: number;
  maxZoom?: number;
  smoothTime?: number;
  draggingSmoothTime?: number;
  dollySpeed?: number;
  truckSpeed?: number;
  azimuthRotateSpeed?: number;
  polarRotateSpeed?: number;
  /** Input policy. `auto` picks touch-first on a coarse pointer, else pointer-first, to avoid platform "bleed". */
  mode?: "auto" | "pointer" | "touch";
}

/** Central place to configure CameraControls: zoom-to-cursor, mouse/touch gesture mapping, and viewport sync. */
export const useConfigureCameraControls = (
  controlsRef: React.MutableRefObject<CameraControlsImpl | null>,
  options?: ConfigureCameraControlsOptions
) => {
  const size = useThree((state) => state.size);
  const dimensionality = useSimulationDimensionality();
  const cameraProjection = useSimulationCameraProjection();

  const minZoom = options?.minZoom ?? 0.05;
  const maxZoom = options?.maxZoom ?? 80;
  const smoothTime = options?.smoothTime ?? 0.14;
  const draggingSmoothTime = options?.draggingSmoothTime ?? 0.02;
  const truckSpeed = options?.truckSpeed ?? 2.0;
  const mode = options?.mode ?? "auto";

  // Coarse/touch detection is centralized in usePointerCapability rather than sniffed here.
  const pointerCapability = usePointerCapability();

  const effectiveMode: "pointer" | "touch" =
    mode === "auto"
      ? pointerCapability === "coarse"
        ? "touch"
        : "pointer"
      : mode;

  // Smaller steps for the mouse and trackpad; touch keeps its own mapping.
  const isTouch = effectiveMode === "touch";
  const dollySpeed = options?.dollySpeed ?? (isTouch ? TOUCH_DOLLY_SPEED : WHEEL_DOLLY_SPEED);
  const rotateSpeed = isTouch ? TOUCH_ROTATE_SPEED : POINTER_ROTATE_SPEED;
  const azimuthRotateSpeed = options?.azimuthRotateSpeed ?? rotateSpeed;
  const polarRotateSpeed = options?.polarRotateSpeed ?? rotateSpeed;

  useEffect(() => {
    const controls = enhanceCameraControls(controlsRef.current);
    if (!controls) return;

    const ACTION = CameraControls.ACTION;

    // Intentional zoom anchoring: zoom/dolly should happen around cursor, not screen center.
    controls.dollyToCursor = true;

    // Clamp zoom for orthographic cameras.
    controls.minZoom = minZoom;
    controls.maxZoom = maxZoom;

    // Feel tuning
    controls.smoothTime = smoothTime;
    controls.draggingSmoothTime = draggingSmoothTime;
    controls.dollySpeed = dollySpeed;
    controls.truckSpeed = truckSpeed;
    controls.azimuthRotateSpeed = azimuthRotateSpeed;
    controls.polarRotateSpeed = polarRotateSpeed;

    // Entering 2D doesn't move the camera; the frame is captured from the current view
    // (see CameraDimensionalityTransition), so we pin polar/azimuth to the current angles
    // instead of clamping to a canonical pose. 3D unlocks free orbit; truck/dolly stay enabled.
    const clamp = resolveRotationClamp(dimensionality === 2, readTargetAngles(controls));
    controls.minPolarAngle = clamp.minPolarAngle;
    controls.maxPolarAngle = clamp.maxPolarAngle;
    controls.minAzimuthAngle = clamp.minAzimuthAngle;
    controls.maxAzimuthAngle = clamp.maxAzimuthAngle;

    // The camera driven by CameraControls is always a PerspectiveCamera, even in
    // orthographic projection (avoids re-instantiation glitches), so zoom uses
    // ACTION.DOLLY (changes distance) rather than ACTION.ZOOM.

    if (effectiveMode === "pointer") {
      // Left drag pans in 2D, orbits in 3D.
      controls.mouseButtons.left = dimensionality === 2 ? ACTION.TRUCK : ACTION.ROTATE;
      controls.mouseButtons.right = ACTION.TRUCK;
      controls.mouseButtons.middle = ACTION.DOLLY;
      controls.mouseButtons.wheel = ACTION.DOLLY;

      // Disable touch gestures in pointer mode to avoid input bleed.
      controls.touches.one = ACTION.NONE;
      controls.touches.two = ACTION.NONE;
      controls.touches.three = ACTION.NONE;
    } else {
      // One finger pans in 2D, orbits in 3D.
      controls.touches.one = dimensionality === 2 ? ACTION.TOUCH_TRUCK : ACTION.TOUCH_ROTATE;
      controls.touches.two = ACTION.TOUCH_DOLLY_TRUCK;
      controls.touches.three = ACTION.TOUCH_TRUCK;

      // Disable mouse gestures (including wheel) in touch mode to avoid input bleed.
      controls.mouseButtons.left = ACTION.NONE;
      controls.mouseButtons.right = ACTION.NONE;
      controls.mouseButtons.middle = ACTION.NONE;
      controls.mouseButtons.wheel = ACTION.NONE;
    }

  }, [
    azimuthRotateSpeed,
    controlsRef,
    dimensionality,
    cameraProjection,
    dollySpeed,
    draggingSmoothTime,
    effectiveMode,
    maxZoom,
    minZoom,
    polarRotateSpeed,
    smoothTime,
    truckSpeed,
  ]);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    // Required for correct cursor anchoring when using renderer viewport and `dollyToCursor`.
    controls.setViewport(0, 0, size.width, size.height);
  }, [controlsRef, size.width, size.height]);
};
