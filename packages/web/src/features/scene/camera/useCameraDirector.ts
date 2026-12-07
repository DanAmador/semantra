import { useEffect, useMemo, type MutableRefObject } from "react";

import { createCameraDirector } from "./cameraDirector";

import { useCameraDirectorStore } from "@/shared/store/cameraDirectorStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

export const useCameraDirector = (
  controlsRef: MutableRefObject<CameraControlsImpl | null>
) => {
  const setDirector = useCameraDirectorStore((state) => state.setDirector);

  const director = useMemo(() => createCameraDirector(controlsRef), [controlsRef]);

  useEffect(() => {
    setDirector(director);
    return () => setDirector(null);
  }, [director, setDirector]);
};
