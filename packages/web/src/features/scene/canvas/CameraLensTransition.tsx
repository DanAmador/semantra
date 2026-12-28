import { useFrame, useThree } from "@react-three/fiber";
import type CameraControls from "camera-controls";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PerspectiveCamera } from "three";
import { OrthographicCamera } from "three";

import { clearTimeout, setTimeout } from "@/shared/lib/timers";
import {
  useSimulationConfigStore,
  usePerspectiveFov,
} from "@/shared/store/simulationConfigStore";

const DEG2RAD = Math.PI / 180;

// Ratio the camera backs up entering ortho / comes forward entering perspective; saved/restored per mode.
const DOLLY_RATIO = 1.35;

// Delay before swapping cameras, after the dolly animation starts (snappy but lets controls begin moving).
const SWAP_DELAY_MS = 50;

/**
 * Manages the transition between a real PerspectiveCamera (always driven by camera-controls) and a
 * real OrthographicCamera: ortho mirrors persp pose each frame, its frustum derives from perspFovRef
 * (never the animated fov), and the swap itself happens in a useEffect, never in useFrame.
 */
export function CameraLensTransition() {
  const set = useThree((s) => s.set);
  // get() returns a stable snapshot of the root state — safe to call in effects.
  const getThree = useThree((s) => s.get);
  const size = useThree((s) => s.size);
  const controls = useThree((s) => s.controls) as CameraControls | null;
  const cameraProjection = useSimulationConfigStore((s) => s.cameraProjection);
  const perspFov = usePerspectiveFov();

  const orthoCamera = useMemo(() => {
    const cam = new OrthographicCamera(-1, 1, 1, -1, 0.1, 500000);
    cam.name = "ortho-runtime";
    return cam;
  }, []);

  // Captured at mount before any swap; stays valid after set({ camera: ortho }).
  const perspCameraRef = useRef<PerspectiveCamera>(null!);

  // Mirrors isOrthoActive so useFrame can read it without subscribing.
  const isOrthoActiveRef = useRef(false);
  // Mirrors size for frame loop reads (avoids stale closure).
  const sizeRef = useRef(size);
  // Source of truth for ortho frustum sizing.
  const perspFovRef = useRef(perspFov);
  const swapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Per-mode distance, for round-trip restoration.
  const savedDistanceRef = useRef<{
    perspective: number | null;
    orthographic: number | null;
  }>({ perspective: null, orthographic: null });

  const [isOrthoActive, setIsOrthoActive] = useState(
    () => useSimulationConfigStore.getState().cameraProjection === "orthographic"
  );

  const syncOrthoFrustum = (distance: number) => {
    const halfH = distance * Math.tan(DEG2RAD * (perspFovRef.current / 2));
    const aspect = sizeRef.current.width / sizeRef.current.height;
    orthoCamera.left = -halfH * aspect;
    orthoCamera.right = halfH * aspect;
    orthoCamera.top = halfH;
    orthoCamera.bottom = -halfH;
    orthoCamera.updateProjectionMatrix();
  };

  useEffect(() => {
    // At mount, state.camera is always the canvas PerspectiveCamera.
    perspCameraRef.current = getThree().camera as PerspectiveCamera;

    const initialProjection = useSimulationConfigStore.getState().cameraProjection;
    const persp = perspCameraRef.current;
    persp.fov = perspFovRef.current;
    persp.updateProjectionMatrix();

    if (initialProjection === "orthographic") {
      isOrthoActiveRef.current = true;
      // The [isOrthoActive] effect below handles the actual set({ camera: orthoCamera }).
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as the canvas opens, only
  }, []);

  useEffect(() => {
    isOrthoActiveRef.current = isOrthoActive;
  }, [isOrthoActive]);

  useEffect(() => {
    sizeRef.current = size;
  }, [size]);

  // Triggered by state, never by useFrame.
  useEffect(() => {
    const persp = perspCameraRef.current;
    if (!persp) return;

    if (isOrthoActive) {
      // One-shot pose + frustum sync before activating ortho (prevents flash).
      orthoCamera.position.copy(persp.position);
      orthoCamera.quaternion.copy(persp.quaternion);
      orthoCamera.near = persp.near;
      orthoCamera.far = persp.far;
      const dist = controls && Number.isFinite(controls.distance)
        ? controls.distance
        : persp.position.length();
      syncOrthoFrustum(dist);
      set({ camera: orthoCamera });
    } else {
      set({ camera: persp });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one swap per lens change; a new canvas size has its own effect below
  }, [isOrthoActive]);

  useEffect(() => {
    if (swapTimerRef.current !== null) {
      clearTimeout(swapTimerRef.current);
      swapTimerRef.current = null;
    }

    if (cameraProjection === "orthographic") {
      if (controls && Number.isFinite(controls.distance)) {
        savedDistanceRef.current.perspective = controls.distance;
        const targetDist =
          savedDistanceRef.current.orthographic ?? controls.distance * DOLLY_RATIO;
        void controls.dollyTo(targetDist, true);
      }
      swapTimerRef.current = setTimeout(() => {
        swapTimerRef.current = null;
        setIsOrthoActive(true);
      }, SWAP_DELAY_MS);
    } else {
      if (controls && Number.isFinite(controls.distance)) {
        savedDistanceRef.current.orthographic = controls.distance;
        const targetDist =
          savedDistanceRef.current.perspective ?? controls.distance / DOLLY_RATIO;
        void controls.dollyTo(targetDist, true);
      }
      setIsOrthoActive(false);
    }

    return () => {
      if (swapTimerRef.current !== null) {
        clearTimeout(swapTimerRef.current);
        swapTimerRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the dolly starts on a lens change only, not when the controls or the lens in use change
  }, [cameraProjection]);

  useEffect(() => {
    perspFovRef.current = perspFov;
    const persp = perspCameraRef.current;
    if (!persp) return;

    if (!isOrthoActive) {
      persp.fov = perspFov;
      persp.updateProjectionMatrix();
    }
    // In ortho mode, useFrame recomputes the frustum from perspFovRef each frame.
  }, [perspFov, isOrthoActive]);

  useEffect(() => {
    if (!isOrthoActive || !controls || !Number.isFinite(controls.distance)) return;
    syncOrthoFrustum(controls.distance);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new size or lens only; `controls` is read as it is then
  }, [size.width, size.height, isOrthoActive]);

  // R3F resizes only the default camera, but camera-controls keeps driving the perspective one
  // while the orthographic lens shows, and framing reads its aspect (fit distance, the free-area
  // offset, #108), so keep it matched to the canvas.
  useEffect(() => {
    const persp = perspCameraRef.current;
    if (!persp || !isOrthoActive || !(size.width > 0) || !(size.height > 0)) return;
    persp.aspect = size.width / size.height;
    persp.updateProjectionMatrix();
  }, [size.width, size.height, isOrthoActive]);

  useEffect(() => {
    return () => {
      if (swapTimerRef.current !== null) clearTimeout(swapTimerRef.current);
      const persp = perspCameraRef.current;
      if (persp) {
        persp.fov = perspFovRef.current;
        persp.updateProjectionMatrix();
        set({ camera: persp });
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as the canvas closes, only
  }, []);

  useFrame(() => {
    const persp = perspCameraRef.current;
    if (!persp || !controls || !Number.isFinite(controls.distance)) return;

    orthoCamera.position.copy(persp.position);
    orthoCamera.quaternion.copy(persp.quaternion);
    orthoCamera.near = persp.near;
    orthoCamera.far = persp.far;

    // Recompute frustum from dolly distance and the user's preferred fov, never the animated one.
    if (isOrthoActiveRef.current) {
      const halfH =
        controls.distance * Math.tan(DEG2RAD * (perspFovRef.current / 2));
      const { width, height } = sizeRef.current;
      const aspect = width / height;
      orthoCamera.left = -halfH * aspect;
      orthoCamera.right = halfH * aspect;
      orthoCamera.top = halfH;
      orthoCamera.bottom = -halfH;
      orthoCamera.updateProjectionMatrix();
    }
  });

  return null;
}
