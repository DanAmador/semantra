import { useFrame } from "@react-three/fiber";
import type { MutableRefObject } from "react";

import { GraphFrameSync } from "./Coordinator/GraphFrameSync";
import { GroupNodeColorSync } from "./Coordinator/GroupNodeColorSync";
import { EdgeHoverNodeOutlines } from "./EdgeHoverNodeOutlines";
import { BatchedEdges } from "./Edges/BatchedEdges";
import { HeightBandNames } from "./HeightBandNames";
import { useNodeEdgeCount } from "./hooks/useNodeEdgeCount";
import { InstancedNodes } from "./Nodes/InstancedNodes";
import { PathConnectionLine } from "./PathConnectionLine";
import { SemanticSinksLayer } from "./Sinks/SemanticSinksLayer";
import { TerritoriesLayer } from "./Territories/TerritoriesLayer";

import {
  useCanvasInteractionBinder,
  useHoveredNodeIntegrity,
  useHoverMetadata,
  useInteractionPointerLifecycle,
  useRegisterContextMenuProviders,
  useRegisterInteractionHandlers,
} from "@/features/interaction/hooks";
import { RenderRunner } from "@/features/scene/canvas/render/RenderRunner";
import { useGraphFrameRuntime } from "@/features/scene/graph/runtime/GraphFrameRuntime";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useSimulationRunner } from "@/features/scene/graph/simulation/hooks/useSimulationRunner";
import { useSimulationRuntimeBridge } from "@/features/scene/graph/simulation/hooks/useSimulationRuntimeBridge";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import { ForceDebugLayer } from "@/features/scene/graph/simulation/ui/ForceDebugLayer";
import { useSimulationWorker } from "@/features/scene/graph/simulation/worker/useSimulationWorker";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import { useCameraConstraints } from "@/features/scene/graph/view/hooks/useCameraConstraints";
import { useCameraNudge } from "@/features/scene/graph/view/hooks/useCameraNudge";
import { useLerpedRenderProjection } from "@/features/scene/graph/view/hooks/useLerpedRenderProjection";
import { useNodeStatsFrame } from "@/features/scene/graph/view/hooks/useNodeStatsFrame";
import { usePathLabelOverlay } from "@/features/scene/graph/view/hooks/usePathLabelOverlay";


interface GraphInteractionSetupOptions {
  nodeLookupRef: MutableRefObject<Map<string, SimulationNode>>;
  nodeGpuPoolRef: MutableRefObject<NodeGpuPool>;
}

const useGraphInteractionSetup = ({
  nodeLookupRef,
  nodeGpuPoolRef,
}: GraphInteractionSetupOptions) => {
  useCanvasInteractionBinder();
  useHoverMetadata();
  useHoveredNodeIntegrity();
  useRegisterInteractionHandlers({
    nodeLookupRef,
    nodeGpuPoolRef,
  });
  useRegisterContextMenuProviders();
  useInteractionPointerLifecycle();
  usePathLabelOverlay();
};

const useGraphSimulationSetup = () => {
  useSimulationWorker();
  useLerpedRenderProjection();
  useSimulationRunner();
  useSimulationRuntimeBridge();
  useCameraConstraints();
  useCameraNudge();
  useNodeStatsFrame();
};

export const GraphScene = () => {
  useNodeEdgeCount();

  const { frameCallbacksRef } = useGraphFrameRuntime();
  const { nodeLookupRef } = useGraphProjectionRuntime();
  const { nodeApiRef, edgeApiRef, nodeGpuPoolRef } = useGraphRenderRuntime();

  useGraphInteractionSetup({
    nodeLookupRef,
    nodeGpuPoolRef,
  });

  useGraphSimulationSetup();

  useFrame(() => {
    frameCallbacksRef.current.forEach((callback) => {
      callback();
    });
  });

  return (
    <>
      <RenderRunner />
      <ForceDebugLayer />
      <SemanticSinksLayer />
      <InstancedNodes />
      <EdgeHoverNodeOutlines />
      <BatchedEdges />
      <PathConnectionLine />
      {/* Unified coordinator that owns the single frame loop for node/edge updates */}
      <GraphFrameSync nodeApiRef={nodeApiRef} edgeApiRef={edgeApiRef} />
      {/* "Colour nodes": the Outline Grouping's Group colours, as the node colour map the frame reads. */}
      <GroupNodeColorSync nodeApiRef={nodeApiRef} />
      {/* After GraphFrameSync so its frame reads this frame's positions; draws behind nodes and edges. */}
      <TerritoriesLayer />
      {/* Height by role's band names, pinned to the Scene's left edge (semantra/obsidian-demo/145). */}
      <HeightBandNames />
    </>
  );
};
