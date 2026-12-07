import { useEffect, useMemo, useRef, useCallback, useState, type ReactNode } from "react";
import type { Group, InstancedMesh} from "three";
import { Sphere, Vector3 } from "three";

import { AttributeAccumulator } from "./Coordinator/AttributeAccumulator";
import type { EdgeGeometryApi, NodeGeometryApi } from "./Coordinator/types";
import { GraphScene } from "./Graph";
import { NodeGpuPool } from "./Nodes/NodeGpuPool";
import { useGraphProjection } from "./projection";

import { CanvasContextProvider } from "@/entities/canvas";
import {
  GraphFrameRuntimeProvider,
  type FrameCallback,
} from "@/features/scene/graph/runtime/GraphFrameRuntime";
import { GraphProjectionRuntimeProvider } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { GraphRenderRuntimeProvider } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { GraphVisualRuntimeProvider } from "@/features/scene/graph/runtime/GraphVisualRuntime";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import type { NodeStats, NodeStatsLimits } from "@/shared/types/graphData";

export const Graph = ({ children }: { children?: ReactNode }) => {
  const nodeObjectsRef = useRef<Map<string, Group>>(new Map());
  const nodeScalesRef = useRef<Map<string, number>>(new Map());
  const { graphProjection, projectionRef, removalFades, arrivals } = useGraphProjection();
  const frameCallbacksRef = useRef<Set<FrameCallback>>(new Set());
  const nodeLookupRef = useRef<Map<string, SimulationNode>>(new Map());

  // Created once: a pool holds the GPU slots and textures of every node, which a render must not rebuild.
  const [nodeGpuPool] = useState(() => new NodeGpuPool());
  const nodeGpuPoolRef = useRef(nodeGpuPool);
  const nodePositionVersionRef = useRef(0);
  const latestSimulationPositionsRef = useRef<Float32Array | null>(null);
  const latestSimulationGenerationRef = useRef(0);
  const latestSimulationSequenceRef = useRef(0);
  const latestRenderPositionsRef = useRef<Float32Array | null>(null);
  const latestRenderSequenceRef = useRef(0);
  const renderedEdgeTopologyVersionRef = useRef(0);
  const simulationTopologyVersionRef = useRef(0);
  const accumulatorRef = useRef<AttributeAccumulator>(
    new AttributeAccumulator({ lerpDurationMs: 200 }),
  );

  const nodeStatsRef = useRef<NodeStats>({
    centroid: new Vector3(),
    center: new Vector3(),
    bounds: new Sphere(),
  });

  const nodeStatsLimitsRef = useRef<NodeStatsLimits>({
    maxRadius: 2000,
  });

  const meshRef = useRef<InstancedMesh | null>(null);
  const nodeApiRef = useRef<NodeGeometryApi | null>(null);
  const edgeApiRef = useRef<EdgeGeometryApi | null>(null);

  useEffect(() => {
    const pool = nodeGpuPoolRef.current;
    return () => {
      pool.dispose();
    };
  }, []);

  // Keep projection-derived refs synchronized during render so consumers read the
  // current projection versions in the same commit that produced them.
  const lookup = nodeLookupRef.current;
  lookup.clear();
  (graphProjection.nodes as SimulationNode[]).forEach((node) => {
    const id = node.id != null ? String(node.id) : null;
    if (id) {
      lookup.set(id, node);
    }
  });
  renderedEdgeTopologyVersionRef.current = graphProjection.structureVersion;
  simulationTopologyVersionRef.current = graphProjection.topologyVersion;

  const registerFrameCallback = useCallback((callback: FrameCallback) => {
    frameCallbacksRef.current.add(callback);
    return () => {
      frameCallbacksRef.current.delete(callback);
    };
  }, []);

  const projectionRuntimeValue = useMemo(
    () => ({
      projectionRef,
      nodeLookupRef,
      renderedEdgeTopologyVersionRef,
      simulationTopologyVersionRef,
      removalFades,
      arrivals,
    }),
    [projectionRef, removalFades, arrivals],
  );

  const renderRuntimeValue = useMemo(
    () => ({
      meshRef,
      nodeGpuPoolRef,
      nodeApiRef,
      edgeApiRef,
      nodePositionVersionRef,
      latestSimulationPositionsRef,
      latestSimulationGenerationRef,
      latestSimulationSequenceRef,
      latestRenderPositionsRef,
      latestRenderSequenceRef,
      nodeStatsRef,
      nodeStatsLimitsRef,
    }),
    [],
  );

  const frameRuntimeValue = useMemo(
    () => ({
      registerFrameCallback,
      frameCallbacksRef,
    }),
    [registerFrameCallback],
  );

  const visualRuntimeValue = useMemo(
    () => ({
      nodeObjectsRef,
      nodeScalesRef,
      accumulatorRef,
    }),
    [],
  );

  return (
    <CanvasContextProvider value={{ meshRef, nodeGpuPoolRef, nodeLookupRef }}>
      <GraphProjectionRuntimeProvider value={projectionRuntimeValue}>
        <GraphRenderRuntimeProvider value={renderRuntimeValue}>
          <GraphFrameRuntimeProvider value={frameRuntimeValue}>
            <GraphVisualRuntimeProvider value={visualRuntimeValue}>
              <GraphScene />
              {children}
            </GraphVisualRuntimeProvider>
          </GraphFrameRuntimeProvider>
        </GraphRenderRuntimeProvider>
      </GraphProjectionRuntimeProvider>
    </CanvasContextProvider>
  );
};
