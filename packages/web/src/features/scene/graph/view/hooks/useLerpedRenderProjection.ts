import { useFrame } from "@react-three/fiber";
import { useRef } from "react";

import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { NODE_STRIDE } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { useSimulationConfigStore } from "@/shared/store";

const DEFAULT_LERP_DURATION_MS = 45;

const ensureBuffer = (
  ref: React.MutableRefObject<Float32Array | null>,
  length: number,
): Float32Array => {
  const current = ref.current;
  if (!current || current.length !== length) {
    const next = new Float32Array(length);
    ref.current = next;
    return next;
  }
  return current;
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const useLerpedRenderProjection = (
  durationMs = DEFAULT_LERP_DURATION_MS,
) => {
  const {
    latestSimulationPositionsRef,
    latestSimulationSequenceRef,
    latestSimulationGenerationRef,
    latestRenderPositionsRef,
    latestRenderSequenceRef,
  } = useGraphRenderRuntime();

  const startPositionsRef = useRef<Float32Array | null>(null);
  const targetPositionsRef = useRef<Float32Array | null>(null);
  const transitionStartedAtRef = useRef(0);
  const targetSequenceRef = useRef(-1);
  const targetGenerationRef = useRef(-1);
  const wasDragActiveRef = useRef(false);

  useFrame(() => {
    const layout = useSimulationStore.getState().simulationLayout;
    if (!layout) return;

    const generation =
      latestSimulationGenerationRef.current || layout.generation;
    const simulationPositions =
      latestSimulationPositionsRef.current &&
      latestSimulationPositionsRef.current.buffer.byteLength > 0
        ? latestSimulationPositionsRef.current
        : layout.positions;

    if (!simulationPositions || simulationPositions.length === 0) return;

    const renderPositions = ensureBuffer(
      latestRenderPositionsRef,
      simulationPositions.length,
    );
    const startPositions = ensureBuffer(
      startPositionsRef,
      simulationPositions.length,
    );
    const targetPositions = ensureBuffer(
      targetPositionsRef,
      simulationPositions.length,
    );

    let transitioned = false;
    const now = performance.now();
    const rawSequence = latestSimulationSequenceRef.current;
    const config = useSimulationConfigStore.getState();
    const isDragActive = config.isDragActive;

    if (targetGenerationRef.current !== generation) {
      targetGenerationRef.current = generation;
      targetSequenceRef.current = rawSequence;
      renderPositions.set(simulationPositions);
      targetPositions.set(simulationPositions);
      startPositions.set(simulationPositions);
      transitionStartedAtRef.current = now;
      latestRenderSequenceRef.current += 1;
      transitioned = true;
    }

    const needsNewTarget =
      targetSequenceRef.current !== rawSequence ||
      (wasDragActiveRef.current && !isDragActive);

    if (needsNewTarget) {
      startPositions.set(renderPositions);
      targetPositions.set(simulationPositions);
      transitionStartedAtRef.current = now;
      targetSequenceRef.current = rawSequence;
      transitioned = true;
    }

    const elapsedMs = now - transitionStartedAtRef.current;
    const t = Math.max(0, Math.min(1, elapsedMs / Math.max(1, durationMs)));
    const draggingPositions = config.draggedNodePositions;

    let wrote = transitioned;
    for (let nodeIndex = 0; nodeIndex < layout.nodeCount; nodeIndex += 1) {
      const offset = nodeIndex * NODE_STRIDE;
      const nodeId = layout.nodeIds[nodeIndex];
      const dragPosition = draggingPositions.get(nodeId);

      const nextX =
        dragPosition?.x ??
        (t >= 1
          ? targetPositions[offset]
          : lerp(startPositions[offset], targetPositions[offset], t));
      const nextY =
        dragPosition?.y ??
        (t >= 1
          ? targetPositions[offset + 1]
          : lerp(startPositions[offset + 1], targetPositions[offset + 1], t));
      const nextZ =
        dragPosition?.z ??
        (t >= 1
          ? targetPositions[offset + 2]
          : lerp(startPositions[offset + 2], targetPositions[offset + 2], t));

      if (
        renderPositions[offset] !== nextX ||
        renderPositions[offset + 1] !== nextY ||
        renderPositions[offset + 2] !== nextZ
      ) {
        renderPositions[offset] = nextX;
        renderPositions[offset + 1] = nextY;
        renderPositions[offset + 2] = nextZ;
        wrote = true;
      }

      const alpha = targetPositions[offset + 3] ?? 1;
      if (renderPositions[offset + 3] !== alpha) {
        renderPositions[offset + 3] = alpha;
        wrote = true;
      }
    }

    if (wrote) {
      latestRenderSequenceRef.current += 1;
    }

    const isTransitionActive = t < 1;
    renderQueue.setContinuous("lerp-projection", isTransitionActive || isDragActive);

    wasDragActiveRef.current = isDragActive;
  });
};
