// Creates a NodeGeometryApi wrapping node instance mesh operations, consumed by GraphFrameSync. Per-frame compute lives in sibling `runtime/` modules; this hook owns only subscription wiring, refs, and scratch objects.

import { useEffect, useRef, useMemo } from "react";
import {
  Object3D as ThreeObject3D,
  Color,
  type InstancedMesh,
  type Clock,
} from "three";

import type { NodeGeometryApi, NodeUpdateBatch } from "../../Coordinator/types";
import {
  applyNodeGeometryUpdates,
  type NodeGeometryFrameState,
} from "../runtime/applyNodeGeometryUpdates";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { NODE_STRIDE } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { getNodeTypeColor } from "@/features/scene/graph/style/graphVisualStyleStore";
import { getGroupNodeColors } from "@/features/scene/graph/style/groupNodeColors";
import type { NodeObject } from "@/shared/types/graphData";
import type { NodeStyle } from "@/shared/types/visualState";

const tempObject = new ThreeObject3D();
const tempColor = new Color();

interface UseNodeGeometryApiArgs {
  meshRef: React.MutableRefObject<InstancedMesh | null>;
}

export const useNodeGeometryApi = ({
  meshRef,
}: UseNodeGeometryApiArgs): React.MutableRefObject<NodeGeometryApi | null> => {
  const { projectionRef, removalFades, arrivals } = useGraphProjectionRuntime();
  const {
    nodeGpuPoolRef,
    nodePositionVersionRef,
    latestRenderPositionsRef,
    latestRenderSequenceRef,
  } = useGraphRenderRuntime();

  const apiRef = useRef<NodeGeometryApi | null>(null);
  const frameStateRef = useRef<NodeGeometryFrameState>({
    lastActiveNodeCount: 0,
    lastAppliedPositionSequence: -1,
    lastMappedSimulationGeneration: null,
    lastMesh: null,
    lastPoolGeneration: 0,
    visualStyleDirty: true,
    nodeColorsDirty: false,
    projectionOpacityDirty: false,
    nodePositionVersion: 0,
  });

  const api: NodeGeometryApi = useMemo(
    () => ({
      nodeAdded: (nodeId: string) => {
        const slot = nodeGpuPoolRef.current.allocate(nodeId);
        if (slot === undefined) return;
        nodePositionVersionRef.current += 1;
      },

      nodeRemoved: (nodeId: string) => {
        const pool = nodeGpuPoolRef.current;
        if (pool.getSlot(nodeId) === undefined) return;
        pool.release(nodeId);
        pool.positionTexture.needsUpdate = true;
        pool.emissiveTexture.needsUpdate = true;
        const mesh = meshRef.current;
        if (mesh) {
          // A growth outside the frame (`nodeAdded`) leaves the mesh its old size until the next
          // `applyUpdates`: it may not draw past its buffer meanwhile.
          mesh.count = Math.min(pool.getHighWaterMark(), mesh.instanceMatrix.count);
        }
        nodePositionVersionRef.current += 1;
      },

      clearNodes: () => {
        const pool = nodeGpuPoolRef.current;
        pool.clear();
        frameStateRef.current.lastActiveNodeCount = 0;
        frameStateRef.current.lastMappedSimulationGeneration = null;
        const mesh = meshRef.current;
        if (mesh) {
          mesh.count = 0;
        }
        nodePositionVersionRef.current += 1;
      },

      markVisualStyleDirty: () => {
        frameStateRef.current.visualStyleDirty = true;
      },

      markNodeColorsDirty: () => {
        frameStateRef.current.nodeColorsDirty = true;
      },

      markProjectionOpacityDirty: () => {
        frameStateRef.current.projectionOpacityDirty = true;
      },

      applyUpdates: (
        batch: NodeUpdateBatch,
        _clock: Clock,
        getNodeStyle: (node: NodeObject<BrainNodeAttributes>) => NodeStyle,
      ) => {
        const mesh = meshRef.current;
        if (!mesh) return;

        const state = frameStateRef.current;
        state.nodePositionVersion = nodePositionVersionRef.current;

        applyNodeGeometryUpdates({
          mesh,
          pool: nodeGpuPoolRef.current,
          nodes: projectionRef.current.nodes as NodeObject<BrainNodeAttributes>[],
          batch,
          getNodeStyle,
          getNodeTypeColor,
          groupNodeColors: getGroupNodeColors(),
          simulationLayout: useSimulationStore.getState().simulationLayout,
          latestRenderPositions: latestRenderPositionsRef.current,
          latestRenderSequence: latestRenderSequenceRef.current,
          nodeStride: NODE_STRIDE,
          state,
          tempObject,
          tempColor,
          removalFades,
          arrivals,
        });

        nodePositionVersionRef.current = state.nodePositionVersion;
      },

      setColor: (nodeId: string, color: string) => {
        const mesh = meshRef.current;
        if (!mesh) return;

        const index = nodeGpuPoolRef.current.getSlot(nodeId);
        if (index !== undefined) {
          tempColor.set(color);
          mesh.setColorAt(index, tempColor);
          if (mesh.instanceColor) {
            mesh.instanceColor.needsUpdate = true;
          }
        }
      },

      setOpacity: (nodeId: string, opacity: number) => {
        const pool = nodeGpuPoolRef.current;
        const index = pool.getSlot(nodeId);
        if (index !== undefined) {
          pool.positionData[index * 4 + 3] = opacity;
          pool.positionTexture.needsUpdate = true;
        }
      },

      setEmissive: (nodeId: string, emissive: number) => {
        const pool = nodeGpuPoolRef.current;
        const index = pool.getSlot(nodeId);
        if (index !== undefined) {
          pool.emissiveData[index * 4] = emissive;
          pool.emissiveTexture.needsUpdate = true;
        }
      },

      setScale: (nodeId: string, scale: number) => {
        const mesh = meshRef.current;
        if (!mesh) return;

        const index = nodeGpuPoolRef.current.getSlot(nodeId);
        if (index !== undefined) {
          mesh.getMatrixAt(index, tempObject.matrix);
          tempObject.matrix.decompose(
            tempObject.position,
            tempObject.quaternion,
            tempObject.scale,
          );
          tempObject.scale.setScalar(scale);
          tempObject.updateMatrix();
          mesh.setMatrixAt(index, tempObject.matrix);
          mesh.instanceMatrix.needsUpdate = true;
        }
      },

      markMatrixDirty: () => {
        const mesh = meshRef.current;
        if (mesh) {
          mesh.instanceMatrix.needsUpdate = true;
        }
      },

      markColorDirty: () => {
        const mesh = meshRef.current;
        if (mesh?.instanceColor) {
          mesh.instanceColor.needsUpdate = true;
        }
      },
    }),
    [
      meshRef,
      projectionRef,
      removalFades,
      arrivals,
      nodeGpuPoolRef,
      nodePositionVersionRef,
      latestRenderPositionsRef,
      latestRenderSequenceRef,
    ],
  );

  useEffect(() => {
    apiRef.current = api;
  }, [api]);

  return apiRef;
};
