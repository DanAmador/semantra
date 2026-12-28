import { useThree } from "@react-three/fiber";
import type CameraControls from "camera-controls";
import { useEffect, useRef } from "react";

import { captureProjectionFrameFromControls } from "@/features/scene/camera/cameraProjectionFrame";
import { PLANE_CONSTRAINT_SETTLE_MS } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";
import {
  useSimulationConfigStore,
  useSimulationDimensionality,
} from "@/shared/store/simulationConfigStore";

// How long to keep the sim warm after a dimensionality toggle so the plane constraint
// can glide nodes onto/off the frame; tied to the constraint's settle window plus a buffer.
const WARM_DURATION_MS = PLANE_CONSTRAINT_SETTLE_MS + 500;

/**
 * A dimensionality change never turns the camera: entering 2D captures the plane the user is
 * already facing and hands it to the projection frame, then warms the simulation so nodes
 * glide onto/off it. Rotation locking lives in useConfigureCameraControls. This component
 * never moves the camera itself; the 2D toggle frames the flattened graph once the glide
 * settles (`switchDimensionality` in `features/scene/camera/dimensionalityReframe.ts`, #108).
 */
export function CameraDimensionalityTransition() {
  const controls = useThree((state) => state.controls) as CameraControls | null;
  const dimensionality = useSimulationDimensionality();

  const prevDimensionality = useRef<number | null>(null);
  const warmTimerId = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!controls) return;

    // First mount: record starting mode without capturing/moving the camera;
    // a hydrated 2D workspace keeps the frame hydration already set.
    if (prevDimensionality.current === null) {
      prevDimensionality.current = dimensionality;
      return;
    }

    if (prevDimensionality.current === dimensionality) return;
    prevDimensionality.current = dimensionality;

    // Entering 2D: capture the frame from the current camera view without moving it.
    if (dimensionality === 2) {
      const frame = captureProjectionFrameFromControls(controls);
      useSimulationConfigStore.getState().setProjectionFrame(frame);
    }

    // Warm the simulation so nodes glide onto/off the plane; the physics just needs to run.
    if (warmTimerId.current !== null) clearTimeout(warmTimerId.current);
    useSimulationConfigStore
      .getState()
      .warmSimulation("dimensionality-transition", { alpha: 1.0, alphaTarget: 0.0 });
    warmTimerId.current = setTimeout(() => {
      useSimulationConfigStore.getState().coolSimulation("dimensionality-transition");
      warmTimerId.current = null;
    }, WARM_DURATION_MS);

    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on a 2D/3D switch only; the camera controls stay the same object
  }, [dimensionality]);

  useEffect(() => {
    return () => {
      if (warmTimerId.current !== null) {
        clearTimeout(warmTimerId.current);
        useSimulationConfigStore.getState().coolSimulation("dimensionality-transition");
      }
    };
  }, []);

  return null;
}
