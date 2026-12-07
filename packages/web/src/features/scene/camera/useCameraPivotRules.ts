import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import { Vector3, type Vector3Like } from "three";

import { setCameraDragMenuSuppression } from "@/features/interaction/state/interactionHubStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { attachCameraDragMenuGuard } from "@/features/scene/camera/cameraDragMenuGuard";
import {
  attachCameraPivotRules,
  type GraphSphere,
  type PivotRuleControls,
} from "@/features/scene/camera/cameraPivotRules";
import { liveSimulationPositions } from "@/features/scene/camera/framingScale";
import { NODE_STRIDE } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { prefersReducedMotion } from "@/shared/lib/motion";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

/**
 * Centroid of the selected nodes where they are NOW (the worker-synced
 * layout). Reads the explicit click/marquee selection only
 * (`useSelectionStore`'s own `nodes`), not the app's wider "active node" set
 * (`getSelectedNodeIds`/`collectActiveNodes`, which also folds in whatever
 * node Node Details has inspected and any in-flight drag nodes). Node Details
 * commonly stays open while the user clicks around the graph, and averaging
 * an inspected node in with a freshly clicked one landed the pivot in empty
 * space between two unrelated nodes instead of on what the user just clicked.
 */
export const selectionCentroid = (): Vector3Like | null => {
  const ids = useSelectionStore.getState().nodes;
  if (ids.size === 0) return null;
  const layout = useSimulationStore.getState().simulationLayout;
  if (!layout) return null;
  let x = 0;
  let y = 0;
  let z = 0;
  let count = 0;
  for (const id of ids) {
    const index = layout.nodeIndexById.get(id);
    if (index === undefined) continue;
    const offset = index * NODE_STRIDE;
    const px = layout.positions[offset];
    const py = layout.positions[offset + 1];
    const pz = layout.positions[offset + 2];
    if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) continue;
    x += px;
    y += py;
    z += pz;
    count += 1;
  }
  return count > 0 ? { x: x / count, y: y / count, z: z / count } : null;
};

/** Centroid (mean live position) and the distance to the outermost node. */
const graphSphere = (): GraphSphere | null => {
  const points = liveSimulationPositions();
  if (points.length === 0) return null;
  let x = 0;
  let y = 0;
  let z = 0;
  for (const point of points) {
    x += point.x ?? 0;
    y += point.y ?? 0;
    z += point.z ?? 0;
  }
  const center = { x: x / points.length, y: y / points.length, z: z / points.length };
  let radius = 0;
  for (const point of points) {
    radius = Math.max(
      radius,
      Math.hypot((point.x ?? 0) - center.x, (point.y ?? 0) - center.y, (point.z ?? 0) - center.z)
    );
  }
  return { center, radius };
};

const nearestNodePosition = (to: Vector3Like): Vector3Like | null => {
  let best: Vector3Like | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const point of liveSimulationPositions()) {
    const distance = Math.hypot(
      (point.x ?? 0) - to.x,
      (point.y ?? 0) - to.y,
      (point.z ?? 0) - to.z
    );
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { x: point.x ?? 0, y: point.y ?? 0, z: point.z ?? 0 };
    }
  }
  return best;
};

const subscribeGestureActive = (listener: (active: boolean) => void) =>
  useCameraControlsStore.subscribe((state, previous) => {
    if (state.isUserGestureActive !== previous.isUserGestureActive) {
      listener(state.isUserGestureActive);
    }
  });

/**
 * Keeps the orbit pivot on what the user is looking at (see
 * `cameraPivotRules.ts`): the selection when one is on screen, and never far
 * off the graph. Also keeps a camera drag from ending in a right-click menu
 * (`cameraDragMenuGuard.ts`). Projection uses the RENDERED camera (orthographic by
 * default), which is what "on screen" means to the user.
 */
export const useCameraPivotRules = (
  controlsRef: React.MutableRefObject<CameraControlsImpl | null>
) => {
  const getThree = useThree((state) => state.get);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const scratch = new Vector3();
    const detachMenuGuard = attachCameraDragMenuGuard(controls, setCameraDragMenuSuppression);
    const detachPivotRules = attachCameraPivotRules(controls as unknown as PivotRuleControls, {
      getSelectionCentroid: selectionCentroid,
      getGraphSphere: graphSphere,
      getNearestNodePosition: nearestNodePosition,
      projectToNdc: (point) => {
        const camera = getThree().camera;
        camera.updateMatrixWorld();
        return scratch.set(point.x, point.y, point.z).project(camera);
      },
      prefersReducedMotion,
      subscribeGestureActive,
    });
    return () => {
      detachMenuGuard();
      detachPivotRules();
    };
  }, [controlsRef, getThree]);
};
