import { CameraControls } from "@react-three/drei";
import { useThree } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";

import { attachCameraActivityTrackingToStore } from "@/features/scene/camera/cameraActivityTracking";
import { watchHostFit } from "@/features/scene/camera/hostFit";
import { watchSceneFrame } from "@/features/scene/camera/refitOnSceneChange";
import { useCameraDirector } from "@/features/scene/camera/useCameraDirector";
import { useCameraPivotRules } from "@/features/scene/camera/useCameraPivotRules";
import { useConfigureCameraControls } from "@/features/scene/camera/useConfigureCameraControls";
import { attachUserGestureTrackingToStore } from "@/features/scene/camera/userGestureTracking";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { type CameraControlsImpl, enhanceCameraControls } from "@/shared/types/cameraControls";

/**
 * Manages camera controls setup, event handling, and state synchronization.
 * Handles camera truck detection, activity state, and cleanup.
 */
export const CameraProvider = ({ children }: { children: React.ReactNode }) => {
  const cameraControlsRef = useRef<CameraControlsImpl | null>(null);

  // Captured once and passed explicitly so drei's camera dep never changes, preventing a new
  // CameraControlsImpl when CameraLensTransition later calls set({ camera: orthoCamera }).
  const get = useThree((s) => s.get);
  const [perspCamera] = useState(() => get().camera);

  const setCameraControlsRef = useCameraControlsStore((state) => state.setCameraControlsRef);
  const setCameraControls = useCameraControlsStore((state) => state.setCameraControls);

  useConfigureCameraControls(cameraControlsRef, { mode: "auto", maxZoom: 80 });
  useCameraDirector(cameraControlsRef);
  // Orbit pivot on the selection, and never far off the graph.
  useCameraPivotRules(cameraControlsRef);

  // The graph stays centred in what the chrome leaves free when that changes (#205).
  useEffect(() => watchSceneFrame(), []);
  // Obsidian's pane: also on grouping and on a big change of size (ticket 319).
  useEffect(() => watchHostFit(), []);

  useEffect(() => {
    setCameraControlsRef(cameraControlsRef);
    // Set the direct instance for SemanticCameraManager compatibility. The child
    // <CameraControls ref> is populated during commit (child layout/passive effects
    // run before this parent effect), so no macrotask deferral is needed here.
    setCameraControls(enhanceCameraControls(cameraControlsRef.current));
    return () => {
      setCameraControlsRef(null);
      setCameraControls(null);
    };
  }, [setCameraControlsRef, setCameraControls]);

  useEffect(() => {
    const controls = cameraControlsRef.current;
    if (!controls) return;

    // `cameraControlsActive`: the person's drag, and the camera's own
    // transitions except the two that run under a Scene in use (Follow graph
    // and an arrival's follow, see `cameraActivityTracking.ts`).
    const detachActivityTracking = attachCameraActivityTrackingToStore(controls);

    // Separate, narrower signal (task 09 fix round 2, finding 1): unlike
    // `cameraControlsActive` above, which is also raised for a purely
    // PROGRAMMATIC transition in "manual" mode (this task's own frames,
    // double-click fly-to, ViewCube, Fit), `isUserGestureActive` is true
    // only while the user is actually touching the camera. Each gesture
    // start also bumps the store's monotonic `gestureGeneration` (fix rounds
    // 3/4), the latch that stops a pending or in-flight auto-frame once the
    // user has moved. The store owns that count, so nothing here resets it.
    const detachGestureTracking = attachUserGestureTrackingToStore(controls);

    return () => {
      detachActivityTracking();
      detachGestureTracking();
    };
  }, []);

  return (
    <>
      <CameraControls ref={cameraControlsRef} camera={perspCamera} makeDefault />
      {children}
    </>
  );
};
