import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { BufferGeometry, InstancedMesh, Scene, type Vector2 } from "three";

import {
  InstancedNodesPickingMaterial,
  decodeNodeSlotFromPixel,
} from "../InstancedNodesPickingMaterial";
import { NODE_PICK_FLOOR_PX } from "../screenRadiusFloor";

import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { createNodeTarget } from "@/features/interaction/utils";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import {
  useCameraMoved,
  useCanvasPointerTracker,
  useGpuPixelReader,
} from "@/features/scene/graph/view/Graph/hoverPickingKit";
import { getPointerCapability } from "@/shared/hooks/usePointerCapability";
import { useSimulationConfigStore } from "@/shared/store";
import { useProjectionFocusStore } from "@/shared/store/projectionFocusStore";


// GPU id-picking for node hover: renders node instances into an id buffer and reads the cursor pixel, resolving hover in O(1) instead of an O(N) CPU ray scan. Under `demand` frameloop, re-picks only on pointer/camera movement, never on simulation-only jitter.
export const useNodeGpuPicking = () => {
  const size = useThree((state) => state.size);

  const { meshRef, nodeGpuPoolRef } = useGraphRenderRuntime();
  const { nodeLookupRef } = useGraphProjectionRuntime();
  const dispatchIntent = useInteractionHubStore((state) => state.dispatchIntent);

  const pickingScene = useMemo(() => new Scene(), []);
  const pickingMaterial = useMemo(() => new InstancedNodesPickingMaterial(), []);
  // Placeholder geometry + instanceMatrix are swapped for the real node mesh's (shared, no copy) in the frame loop, so
  // the placeholder holds one instance only: the pool grows, and the real mesh's matrices grow with it.
  const placeholderGeometry = useMemo(() => new BufferGeometry(), []);
  const pickingMesh = useMemo(() => {
    const mesh = new InstancedMesh(placeholderGeometry, pickingMaterial, 1);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    return mesh;
  }, [placeholderGeometry, pickingMaterial]);

  useEffect(() => {
    pickingScene.add(pickingMesh);
    return () => {
      pickingScene.remove(pickingMesh);
    };
  }, [pickingScene, pickingMesh]);

  const { readAt } = useGpuPixelReader(pickingScene);

  const needsPickRef = useRef(false);
  const hoveredIdRef = useRef<string | null>(null);
  // A camera-matrix change means nodes slid under the cursor; hover must be re-resolved.
  const cameraMoved = useCameraMoved();

  const emitHoverEnd = () => {
    if (hoveredIdRef.current === null) return;
    hoveredIdRef.current = null;
    dispatchIntent({ type: "hoverEnd", target: { type: "node", id: null } });
  };

  // Keep the demand frameloop awake while the pointer is over the canvas: hover is a
  // multi-stage pipeline (pick -> intent -> derivation -> lerp) and relying on each stage
  // to schedule the next frame left gaps, including a hover-OFF flush that never ran.
  const { isOverRef, mousePosRef, originRef } = useCanvasPointerTracker({
    onOverChange: (over) => {
      renderQueue.setContinuous("node-hover-pick", over);
      if (!over) {
        needsPickRef.current = false;
        emitHoverEnd();
      }
    },
    onMove: () => {
      needsPickRef.current = true;
    },
  });

  // The tracker does not fire onOverChange on unmount; release the render lease explicitly.
  useEffect(
    () => () => {
      renderQueue.setContinuous("node-hover-pick", false);
    },
    [],
  );

  useFrame(() => {
    if (!isOverRef.current) return;

    // Re-pick on pointer OR camera movement, but not simulation-only node jitter. Called
    // every frame (not behind needsPick) so the snapshot stays current.
    const movedThisFrame = cameraMoved();
    if (!needsPickRef.current && !movedThisFrame) return;

    // Hover is suppressed during a drag; keep the held state and re-pick once it ends.
    if (useSimulationConfigStore.getState().isDragActive) return;
    needsPickRef.current = false;

    const realMesh = meshRef.current;
    if (!realMesh) return;

    // Share the real geometry + instance transforms (no copy) so the pick is pixel-identical
    // to the rendered node, and match count + world transform.
    if (pickingMesh.instanceMatrix !== realMesh.instanceMatrix) {
      pickingMesh.instanceMatrix = realMesh.instanceMatrix;
    }
    if (pickingMesh.geometry !== realMesh.geometry) {
      pickingMesh.geometry = realMesh.geometry;
    }
    pickingMesh.count = realMesh.count;
    pickingMesh.matrix.copy(realMesh.matrixWorld);
    pickingMesh.matrixWorldNeedsUpdate = true;
    // The id buffer is the canvas's size: the pass measures each pixel's distance to a node's centre in it.
    (pickingMaterial.uniforms.uViewport.value as Vector2).set(size.width, size.height);
    // A finger only picks here while it draws a path (`hoverPickingKit`): give it a fingertip.
    pickingMaterial.uniforms.uPickFloorPx.value = NODE_PICK_FLOOR_PX[getPointerCapability()];

    // A null read means the cursor is off-canvas; treat it as a miss.
    const pixel = readAt(mousePosRef.current.x, mousePosRef.current.y, originRef.current);
    if (pixel === null) {
      emitHoverEnd();
      return;
    }

    const slot = decodeNodeSlotFromPixel(pixel);
    const nodeId = slot === null ? null : nodeGpuPoolRef.current.getNodeIdAtSlot(slot);
    if (!nodeId) {
      emitHoverEnd();
      return;
    }

    // Respect hide-mode: hidden (non-focus) nodes are not hoverable.
    const focusState = useProjectionFocusStore.getState();
    if (focusState.mode === "hide" && !focusState.focusSet.has(nodeId)) {
      emitHoverEnd();
      return;
    }

    if (hoveredIdRef.current === nodeId) return;

    const node = nodeLookupRef.current.get(nodeId);
    if (!node) {
      emitHoverEnd();
      return;
    }
    hoveredIdRef.current = nodeId;
    dispatchIntent({ type: "hover", target: createNodeTarget(node) });
  });

  useEffect(() => {
    return () => {
      pickingMaterial.dispose();
      // Dispose only our placeholder; the mesh shares the node mesh's owned geometry after frame 1.
      placeholderGeometry.dispose();
    };
  }, [pickingMaterial, placeholderGeometry]);
};
