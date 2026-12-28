import { useThree } from "@react-three/fiber";
import type CameraControls from "camera-controls";
import { useEffect, useRef } from "react";

import { fitCameraToGraph } from "@/features/scene/camera/fitCameraToGraph";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

/** Delay after nodes first appear before fitting the camera, so the initial layout can spread out. */
const AUTO_FIT_DELAY_MS = 1500;

/**
 * One-shot camera fit that frames all simulation nodes after the initial
 * layout has had time to settle.
 */
export function GraphAutoFit() {
  const controls = useThree((s) => s.controls) as CameraControls | null;

  const hasFit = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Zustand subscriber (not a React hook): zero re-renders on position updates.
    const unsub = useSimulationStore.subscribe((state, prevState) => {
      const size = state.nodeLookup.size;
      const prevSize = prevState.nodeLookup.size;

      // Act once, only on the 0→N transition (graph first populated).
      if (hasFit.current || prevSize !== 0 || size === 0) return;

      const cameraMode = useCameraControlsStore.getState().cameraMode;
      if (cameraMode === "manual") return;

      // Cancel any previous pending timer (e.g., if graph reloads quickly).
      if (timerRef.current !== null) clearTimeout(timerRef.current);

      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (hasFit.current || !controls) return;
        hasFit.current = true;
        fitCameraToGraph(controls);
      }, AUTO_FIT_DELAY_MS);
    });

    return () => {
      unsub();
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, [controls]);

  return null;
}
