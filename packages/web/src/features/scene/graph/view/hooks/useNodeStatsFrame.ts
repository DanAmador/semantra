import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import { Box3, Vector3 } from "three";

import { useGraphProjectionRuntime } from "@/features/scene/graph/runtime/GraphProjectionRuntime";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { NODE_STRIDE } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { useProjectionFocusStore } from "@/shared/store/projectionFocusStore";

const THROTTLE_MS = 100;
const ZERO_VECTOR3 = new Vector3(0, 0, 0);

export const computeNodeStatsFromPositions = (
    positions: Float32Array,
    nodesOrCount: number | Array<{ id: string | number }>,
    isHideMode = false,
    focusSet = new Set<string>(),
) => {
    const nodes = typeof nodesOrCount === "number"
        ? Array.from({ length: nodesOrCount }, (_, idx) => ({ id: idx }))
        : nodesOrCount;
    const nodeCount = nodes.length;
    if (nodeCount === 0) return null;

    const box = new Box3();
    const point = new Vector3();
    let sumX = 0, sumY = 0, sumZ = 0;
    let validCount = 0;
    box.makeEmpty();
    const validIndices: number[] = [];

    for (let i = 0; i < nodeCount; i++) {
        const nodeId = String(nodes[i].id);
        if (isHideMode && !focusSet.has(nodeId)) {
            continue;
        }
        validIndices.push(i);
        const offset = i * NODE_STRIDE;
        const x = positions[offset] || 0;
        const y = positions[offset + 1] || 0;
        const z = positions[offset + 2] || 0;
        sumX += x; sumY += y; sumZ += z;
        point.set(x, y, z);
        box.expandByPoint(point);
        validCount++;
    }

    if (validCount === 0) return null;

    const center = new Vector3();
    box.getCenter(center);
    let maxDistSq = 0;
    for (let j = 0; j < validIndices.length; j++) {
        const i = validIndices[j];
        const offset = i * NODE_STRIDE;
        const dx = (positions[offset] || 0) - center.x;
        const dy = (positions[offset + 1] || 0) - center.y;
        const dz = (positions[offset + 2] || 0) - center.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq > maxDistSq) maxDistSq = distSq;
    }
    return {
        centroid: new Vector3(sumX / validCount, sumY / validCount, sumZ / validCount),
        center,
        radius: Math.sqrt(maxDistSq),
    };
};

export const useNodeStatsFrame = () => {
    const { projectionRef } = useGraphProjectionRuntime();
    const { nodeStatsRef, latestSimulationPositionsRef } = useGraphRenderRuntime();
    const lastRunRef = useRef(0);
    const boundsBoxRef = useRef(new Box3());
    const centerVecRef = useRef(new Vector3());

    useFrame(() => {
        const now = performance.now();
        if (now - lastRunRef.current < THROTTLE_MS) return;
        lastRunRef.current = now;

        const nodes = projectionRef.current?.nodes ?? [];
        const positions = latestSimulationPositionsRef.current;
        if (!positions || nodes.length === 0) return;

        const focusState = useProjectionFocusStore.getState();
        const result = computeNodeStatsFromPositions(
            positions,
            nodes,
            focusState.mode === "hide",
            focusState.focusSet
        );
        if (!result) return;

        if (nodeStatsRef?.current) {
            const stats = nodeStatsRef.current;
            stats.centroid.copy(result.centroid);
            stats.center.copy(result.center);
            stats.bounds.center.copy(result.center);
            stats.bounds.radius = result.radius;
            boundsBoxRef.current.setFromCenterAndSize(result.center, ZERO_VECTOR3);
            centerVecRef.current.copy(result.center);
        }
    });

    return { boundsBoxRef, centerVecRef };
};
