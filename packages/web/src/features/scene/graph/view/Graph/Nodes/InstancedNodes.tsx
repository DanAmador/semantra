import { useThree } from "@react-three/fiber";
import { Select } from "@react-three/postprocessing";
import { useEffect, useMemo, useState } from "react";

import { useInstancedNodeInteractionHandlers } from "./hooks/useInstancedNodeInteractionHandlers";
import { useNodeGeometryApi } from "./hooks/useNodeGeometryApi";
import { useNodeGpuPicking } from "./hooks/useNodeGpuPicking";
import { useNodeInstancesController } from "./hooks/useNodeInstancesController";
import { createInstancedNodeRaycast } from "./instancedNodeRaycast";
import { NODE_PICK_FLOOR_PX } from "./screenRadiusFloor";

import { useGraphStore } from "@/entities/brain/store";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { getPointerCapability } from "@/shared/hooks/usePointerCapability";

export const InstancedNodes = () => {
  const { meshRef, geometry, material } = useNodeInstancesController();
  const projectionRuntime = useGraphProjectionRuntime();
  const renderRuntime = useGraphRenderRuntime();

  const nodeApiRef = useNodeGeometryApi({ meshRef });

  // The mesh is built for the pool's capacity as it is now and is never rebuilt by React: when the
  // pool grows, `applyNodeGeometryUpdates` makes room in place (`resizeInstancedMesh`).
  const [initialCapacity] = useState(() => renderRuntime.nodeGpuPoolRef.current.capacity);

  const setMeshRef = useGraphStore((state) => state.setMeshRef);
  const { handlers: nodeInteractionHandlers } =
    useInstancedNodeInteractionHandlers({
      nodeGpuPoolRef: renderRuntime.nodeGpuPoolRef,
      nodeLookupRef: projectionRuntime.nodeLookupRef,
    });

  // Continuous hover is resolved by a single-pass GPU id-pick (O(1), frame-accurate).
  useNodeGpuPicking();

  const getThree = useThree((state) => state.get);
  const raycast = useMemo(
    () =>
      createInstancedNodeRaycast({
        getPool: () => renderRuntime.nodeGpuPoolRef.current,
        getNodeById: (nodeId) => projectionRuntime.nodeLookupRef.current.get(nodeId),
        // A finger gets a fingertip-sized target however far the camera stands.
        getScreenFloor: () => ({
          viewportHeightPx: getThree().size.height,
          floorPx: NODE_PICK_FLOOR_PX[getPointerCapability()],
        }),
      }),
    [renderRuntime.nodeGpuPoolRef, projectionRuntime.nodeLookupRef, getThree]
  );

  // Expose meshRef and nodeApiRef to the unified coordinator, and meshRef to the store.
  useEffect(() => {
    const mesh = meshRef.current;
    const nodeApi = nodeApiRef.current;
    renderRuntime.meshRef.current = mesh;
    renderRuntime.nodeApiRef.current = nodeApi;
    if (useGraphStore.getState().meshRef.current !== mesh) {
      setMeshRef(meshRef);
    }
    return () => {
      if (renderRuntime.meshRef.current === mesh) {
        renderRuntime.meshRef.current = null;
      }
      if (renderRuntime.nodeApiRef.current === nodeApi) {
        renderRuntime.nodeApiRef.current = null;
      }
    };
  }, [meshRef, nodeApiRef, renderRuntime, setMeshRef]);

  // Set renderOrder directly on the mesh to ensure nodes render after edges
  useEffect(() => {
    if (meshRef.current) {
      meshRef.current.renderOrder = 1;
      meshRef.current.count = renderRuntime.nodeGpuPoolRef.current.getHighWaterMark();
    }
  }, [renderRuntime.nodeGpuPoolRef, meshRef]);

  return (
    // Use instancedMesh directly instead of drei's Instances: Instances manages
    // mesh.count via its own useFrame (based on child <Instance> components),
    // which zeroes count when there are no children, fighting imperative setMatrixAt.
    <Select enabled>
      <instancedMesh
        ref={meshRef}
        args={[geometry, material, initialCapacity]}
        frustumCulled={false}
        renderOrder={1}
        raycast={raycast}
        {...nodeInteractionHandlers}
      />
    </Select>
  );
};
