import { useFrame } from "@react-three/fiber";
import { useRef, type MutableRefObject } from "react";

import type { AttributeAccumulator } from "./AttributeAccumulator";
import { shouldRebuildEdges } from "./edgeRebuild";
import type {
  EdgeGeometryApi,
  NodeGeometryApi,
  NodeUpdateBatch,
} from "./types";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import type { ArrivalSprings } from "@/features/scene/graph/view/Graph/projection/arrivalSprings";
import type { RemovalFades } from "@/features/scene/graph/view/Graph/projection/removalFades";
import { useSimulationConfigStore } from "@/shared/store";
import type { NodeObject } from "@/shared/types/graphData";
import type { NodeStyle } from "@/shared/types/visualState";

interface UseGraphFramePipelineOptions {
  accumulatorRef: MutableRefObject<AttributeAccumulator>;
  nodeApiRef: MutableRefObject<NodeGeometryApi | null>;
  edgeApiRef: MutableRefObject<EdgeGeometryApi | null>;
  nodePositionVersionRef: MutableRefObject<number>;
  renderedEdgeTopologyVersionRef: MutableRefObject<number>;
  getNodeStyle: (node: NodeObject<BrainNodeAttributes>) => NodeStyle;
  applyLabelVisualState: (nodeBatch: NodeUpdateBatch) => void;
  /** Removal fades (#75): ticked once a frame; while any fade runs, frames keep coming. */
  removalFades?: RemovalFades;
  /** Arrivals: ticked once a frame; while any node arrives, frames keep coming. */
  arrivals?: ArrivalSprings;
}

export const useGraphFramePipeline = ({
  accumulatorRef,
  nodeApiRef,
  edgeApiRef,
  nodePositionVersionRef,
  renderedEdgeTopologyVersionRef,
  getNodeStyle,
  applyLabelVisualState,
  removalFades,
  arrivals,
}: UseGraphFramePipelineOptions) => {
  const lastNodePositionVersionRef = useRef(0);
  const lastRenderedEdgeTopologyVersionRef = useRef(0);
  const lastRemovalFadeVersionRef = useRef(0);
  const lastExpiredFadeVersionRef = useRef(0);

  useFrame(({ clock }, delta) => {
    const accumulator = accumulatorRef.current;
    const deltaMs = Math.min(delta * 1000, 33);
    // One clock read for this frame's fades; ghosts whose time is up are let go below.
    removalFades?.tick();
    arrivals?.tick();

    accumulator.processQueue();

    const nodeBatch = accumulator.tickNodeLerps(deltaMs);
    const edgeBatch = accumulator.tickEdgeLerps(clock.getElapsedTime());

    applyLabelVisualState(nodeBatch);

    const nodeApi = nodeApiRef.current;
    if (nodeApi) {
      nodeApi.applyUpdates(nodeBatch, clock, getNodeStyle);
    }

    const edgeApi = edgeApiRef.current;
    if (!edgeApi) {
      return;
    }

    edgeApi.applyUpdates(edgeBatch, clock);

    const currentNodePositionVersion = nodePositionVersionRef.current;
    const currentRenderedEdgeTopologyVersion =
      renderedEdgeTopologyVersionRef.current;
    const currentRemovalFadeVersion = removalFades?.version ?? 0;
    const currentExpiredFadeVersion = removalFades?.expiredVersion ?? 0;
    if (
      shouldRebuildEdges({
        nodePositionVersion: currentNodePositionVersion,
        previousNodePositionVersion: lastNodePositionVersionRef.current,
        renderedEdgeTopologyVersion: currentRenderedEdgeTopologyVersion,
        previousRenderedEdgeTopologyVersion:
          lastRenderedEdgeTopologyVersionRef.current,
        removalFadeVersion: currentRemovalFadeVersion,
        previousRemovalFadeVersion: lastRemovalFadeVersionRef.current,
      })
    ) {
      lastNodePositionVersionRef.current = currentNodePositionVersion;
      lastRenderedEdgeTopologyVersionRef.current =
        currentRenderedEdgeTopologyVersion;
      lastRemovalFadeVersionRef.current = currentRemovalFadeVersion;
      // The rebuild draws only the ghosts still fading.
      lastExpiredFadeVersionRef.current = currentExpiredFadeVersion;
      edgeApi.rebuildEdges();
    } else if (currentExpiredFadeVersion !== lastExpiredFadeVersionRef.current) {
      // A fade ran out: its ghost links go, and nothing else is redrawn.
      lastExpiredFadeVersionRef.current = currentExpiredFadeVersion;
      edgeApi.releaseFadedLinks();
    }

    const { simulationInProgress, simulationWarmReasonCount } =
      useSimulationConfigStore.getState();
    const simulationActive =
      simulationInProgress || simulationWarmReasonCount > 0;
    const hasNodeBatchWork =
      nodeBatch.needsMatrixUpdate ||
      nodeBatch.needsColorUpdate ||
      nodeBatch.needsTextureUpdate ||
      nodeBatch.needsLabelUpdate ||
      nodeBatch.scales.size > 0 ||
      nodeBatch.opacities.size > 0 ||
      nodeBatch.emissives.size > 0 ||
      nodeBatch.colors.size > 0;
    const hasEdgeBatchWork =
      edgeBatch.needsStyleUpdate ||
      edgeBatch.needsNodeIndexUpdate ||
      edgeBatch.styles.size > 0 ||
      edgeBatch.nodeIndices.size > 0;

    const nowSec = clock.getElapsedTime();
    renderQueue.setContinuous("simulation", simulationActive);
    renderQueue.setContinuous("node-lerps", accumulator.hasActiveLerps() || hasNodeBatchWork);
    renderQueue.setContinuous("edge-fade", accumulator.hasActiveEdgeTransitions(nowSec) || hasEdgeBatchWork);
    renderQueue.setContinuous("removal-fade", removalFades?.hasFades() ?? false);
    renderQueue.setContinuous("arrival", arrivals?.hasArrivals() ?? false);
  });
};
