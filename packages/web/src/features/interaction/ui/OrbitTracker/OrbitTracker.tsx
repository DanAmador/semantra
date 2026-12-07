import { useFrame } from "@react-three/fiber";

import { useCanvasContext } from "@/entities/canvas";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

/**
 * Headless canvas component, renders nothing, runs useFrame to keep
 * the camera orbit target locked to a moving node when orbit mode is active.
 * Must live inside <Canvas> to access the R3F context.
 */
export const OrbitTracker = () => {
  const { nodeGpuPoolRef } = useCanvasContext();
  const orbitTarget = useCameraControlsStore((state) => state.orbitTarget);
  const cameraControls = useCameraControlsStore((state) => state.cameraControls);
  const cameraControlsActive = useCameraControlsStore(
    (state) => state.cameraControlsActive
  );

  useFrame(() => {
    if (
      cameraControlsActive ||
      orbitTarget?.kind !== "node" ||
      !orbitTarget.nodeId ||
      !cameraControls
    ) {
      return;
    }

    const pool = nodeGpuPoolRef.current;
    const idx = pool.getSlot(orbitTarget.nodeId);
    const data = pool.positionData;
    if (idx === undefined) return;

    const x = data[idx * 4];
    const y = data[idx * 4 + 1];
    const z = data[idx * 4 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;

    void cameraControls.setTarget(x, y, z, false);
  });

  return null;
};
