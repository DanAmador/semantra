import { useThree } from "@react-three/fiber";
import { useCallback, useMemo } from "react";

import { useCanvasContext } from "@/entities/canvas";
import { usePointerAdapter } from "@/features/interaction/adapters/usePointerAdapter";
import type { InteractionTarget } from "@/features/interaction/intents";
import { getContextMenuDistance , setRayFromOffset, worldFromRaycaster , getWorldPositionFromEventRay } from "@/features/interaction/utils";
import type { PointerInputEvent } from "@/features/interaction/utils";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";

interface UseCanvasInteractionBinderOptions {
  enableRightClickContextMenu?: boolean;
  enableLongPressContextMenu?: boolean;
}

export const useCanvasInteractionBinder = ({
  enableRightClickContextMenu,
  enableLongPressContextMenu,
}: UseCanvasInteractionBinderOptions = {}) => {
  const camera = useThree((state) => state.camera);
  const raycaster = useThree((state) => state.raycaster);
  const gl = useThree((state) => state.gl);
  const { meshRef } = useCanvasContext();

  const cameraControlsRef = useCameraControlsStore((s) => s.cameraControlsRef);
  const orbitTarget = useCameraControlsStore((s) => s.orbitTarget);
  const cameraControls = useCameraControlsStore((s) => s.cameraControls);

  const syncRayFromOffset = useCallback(
    (offsetX: number, offsetY: number) => {
      const element = gl.domElement;
      setRayFromOffset(offsetX, offsetY, camera, raycaster, element);
    },
    [camera, gl.domElement, raycaster]
  );

  const hitTestFn = useCallback(
    (event: PointerEvent): InteractionTarget | null => {
      if (!gl.domElement) {
        return null;
      }

      syncRayFromOffset(event.offsetX ?? 0, event.offsetY ?? 0);
      const mesh = meshRef.current;
      if (mesh && raycaster.intersectObject(mesh, false).length > 0) {
        return { type: "ui", id: "hit-test" };
      }

      const menuDistance = getContextMenuDistance(
        camera,
        cameraControlsRef,
        orbitTarget,
        cameraControls
      );
      const worldPosition = worldFromRaycaster(raycaster, menuDistance);

      return {
        type: "canvas",
        id: null,
        worldPosition,
      };
    },
    [
      cameraControls,
      orbitTarget,
      cameraControlsRef,
      camera,
      gl.domElement,
      meshRef,
      raycaster,
      syncRayFromOffset,
    ]
  );

  const resolveCanvasTarget = useCallback(
    (event: PointerInputEvent, _distance: number): InteractionTarget | null => {
      const menuDistance = getContextMenuDistance(
        camera,
        cameraControlsRef,
        orbitTarget,
        cameraControls
      );
      const world = getWorldPositionFromEventRay(event, menuDistance);
      if (!world) {
        return { type: "canvas", id: null };
      }
      return { type: "canvas", id: null, worldPosition: world };
    },
    [camera, cameraControls, orbitTarget, cameraControlsRef]
  );

  const gestureTarget = useMemo(() => {
    const element = gl.domElement;
    if (!element) {
      return undefined;
    }
    return { target: element };
  }, [gl.domElement]);

  usePointerAdapter(
    {
      hitTestFn,
      isCanvas: true,
      enableHover: false,
      enableSelectOnPointerUp: false,
      enableRightClickContextMenu,
      enableLongPressContextMenu,
      canvasWorldPositionDistance: getContextMenuDistance(
        camera,
        cameraControlsRef,
        orbitTarget
      ),
      resolveCanvasTarget,
    },
    gestureTarget
  );
};
