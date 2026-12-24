import { useCallback, useEffect, useState } from "react";

import { EDGE_CAPACITY_STEP, grownEdgeCapacity } from "./EdgeBufferManager";
import { useEdgeBufferActions } from "./hooks/useEdgeBufferActions";
import { useEdgeBuffers } from "./hooks/useEdgeBuffers";
import { useEdgeEventHandlers } from "./hooks/useEdgeEventHandlers";
import { useEdgeFocus } from "./hooks/useEdgeFocus";
import { useEdgeGeometryApi } from "./hooks/useEdgeGeometryApi";
import { useEdgeGpuPicking } from "./hooks/useEdgeGpuPicking";
import { useEdgeGroups } from "./hooks/useEdgeGroups";
import { useEdgeViewport } from "./hooks/useEdgeViewport";

import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";

export const BatchedEdges = () => {
  const renderRuntime = useGraphRenderRuntime();
  const { projectionRef } = useGraphProjectionRuntime();
  // The buffer grows with the Scene: when an edge finds no free slot, the next size that holds
  // every projected link replaces it (a new geometry, keyed below) and the rebuild refills it.
  const [capacity, setCapacity] = useState(EDGE_CAPACITY_STEP);
  const grow = useCallback((full: number) => {
    setCapacity((pending) => grownEdgeCapacity(pending, full, projectionRef.current.links.length));
  }, [projectionRef]);
  const bufferApi = useEdgeBuffers(capacity, grow);
  const { upsertEdge, rebuildEdges, releaseFadedLinks, removeEdgeFromBuffers } = useEdgeBufferActions({ bufferApi });

  const edgeApiRef = useEdgeGeometryApi({
    bufferApi,
    rebuildEdges,
    releaseFadedLinks,
  });

  useEffect(() => {
     
    renderRuntime.edgeApiRef.current = edgeApiRef.current;
    return () => {
       
      renderRuntime.edgeApiRef.current = null;
    };
  }, [edgeApiRef, renderRuntime]);

  useEdgeGroups(bufferApi.material, rebuildEdges);
  useEdgeFocus(bufferApi.material);
  useEdgeViewport(bufferApi.material);

  useEffect(() => {
    rebuildEdges();
  }, [rebuildEdges]);

  useEdgeEventHandlers({
    bufferApi,
    upsertEdge,
    removeEdgeFromBuffers,
  });

  useEdgeGpuPicking(bufferApi);

  const { material, geometry } = bufferApi;

  return (
    <mesh key={capacity} geometry={geometry} material={material} frustumCulled={false} renderOrder={-1} />
  );
};
