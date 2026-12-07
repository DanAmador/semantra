/** Creates an EdgeGeometryApi wrapping the edge buffer operations, consumed by the GraphFrameSync coordinator. */

import { useEffect, useRef, useMemo } from "react";
import type { Clock } from "three";

import type { EdgeGeometryApi, EdgeUpdateBatch } from "../../Coordinator/types";
import { GroupCentroids, useEdgeGroupStore } from "../edgeGroups";

import type { EdgeBufferApi } from "./useEdgeBuffers";


import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { subscribeSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useGraphVisualStyleStore } from "@/features/scene/graph/style/graphVisualStyleStore";
import { relationSlotsKey, relationSlotsOf } from "@/features/scene/graph/style/sceneLook";

interface UseEdgeGeometryApiArgs {
    bufferApi: EdgeBufferApi;
    rebuildEdges: () => void;
    releaseFadedLinks: () => void;
}

export const useEdgeGeometryApi = ({
    bufferApi,
    rebuildEdges,
    releaseFadedLinks,
}: UseEdgeGeometryApiArgs): React.MutableRefObject<EdgeGeometryApi | null> => {
    const { nodeGpuPoolRef, meshRef } = useGraphRenderRuntime();
    const material = bufferApi.material;

    const apiRef = useRef<EdgeGeometryApi | null>(null);
    // Where each Group's centre is now, which the links between Groups bundle through.
    const centroids = useMemo(() => new GroupCentroids(), []);

    useEffect(() => {
        material.updateLook(useGraphVisualStyleStore.getState().look);
        return useGraphVisualStyleStore.subscribe((state, previousState) => {
            if (state.look === previousState.look) return;
            material.updateLook(state.look);
            // A relation given a look of its own (or losing it) moves links between slots: each
            // link is written again with its relation's slot. A value changing only re-uploads.
            if (relationSlotsKey(relationSlotsOf(state.look)) !== relationSlotsKey(relationSlotsOf(previousState.look))) {
                rebuildEdges();
            }
            renderQueue.requestFrame("visual-style-links");
        });
    }, [material, rebuildEdges]);

    // Light or dark (#131): links recolour in place, then one frame shows them.
    useEffect(
        () =>
            subscribeSceneTheme((theme) => {
                material.applySceneTheme(theme);
                renderQueue.requestFrame("scene-theme-edges");
            }),
        [material],
    );

    const api: EdgeGeometryApi = useMemo(
        () => ({
            applyUpdates: (batch: EdgeUpdateBatch, clock: Clock) => {
                const pool = nodeGpuPoolRef.current;
                material.uniforms.nodePositionTexture.value = pool.positionTexture;
                material.uniforms.nodeTextureSize.value = pool.textureSize;
                material.syncNodeColors(meshRef.current, pool.textureSize);
                if (centroids.update(pool, useEdgeGroupStore.getState().groups)) {
                    material.setGroupCentroids(centroids.data);
                }

                // Pulse time uniform: wrapped to keep float precision inside fract().
                const elapsed = clock.getElapsedTime();
                material.uniforms.time.value = elapsed - Math.floor(elapsed / 1000) * 1000;
                // Cross-fade clock: monotonic seconds, NOT wrapped (linear diff).
                material.uniforms.animTime.value = elapsed;

                if (batch.needsStyleUpdate) {
                    batch.styles.forEach((style, edgeKey) => {
                        const index = bufferApi.manager.getIndex(edgeKey);
                        if (index !== undefined) {
                            bufferApi.applyStyle(
                                index,
                                style.state,
                                style.prevState,
                                style.transitionStart,
                                style.curvature
                            );
                        }
                    });
                    bufferApi.markStyleAttributes();
                }

                if (batch.needsNodeIndexUpdate) {
                    batch.nodeIndices.forEach((indices, edgeKey) => {
                        const index = bufferApi.manager.getIndex(edgeKey);
                        if (index !== undefined) {
                            bufferApi.setNodeIndices(index, indices.source, indices.target);
                        }
                    });
                    bufferApi.markNodeIndexAttributes();
                }
            },

            setStyle: (edgeKey: string, state: number, curvature: number) => {
                const index = bufferApi.manager.getIndex(edgeKey);
                if (index !== undefined) {
                    // Direct set with no animation: prev = state, start = 0 (blend = 1).
                    bufferApi.applyStyle(index, state, state, 0, curvature);
                    bufferApi.markStyleAttributes();
                }
            },

            setNodeIndices: (edgeKey: string, source: number, target: number) => {
                const index = bufferApi.manager.getIndex(edgeKey);
                if (index !== undefined) {
                    bufferApi.setNodeIndices(index, source, target);
                    bufferApi.markNodeIndexAttributes();
                }
            },

            markStyleDirty: () => {
                bufferApi.markStyleAttributes();
            },

            markNodeIndexDirty: () => {
                bufferApi.markNodeIndexAttributes();
            },

            rebuildEdges,

            releaseFadedLinks,
        }),
        [bufferApi, centroids, material, meshRef, nodeGpuPoolRef, rebuildEdges, releaseFadedLinks]
    );

    useEffect(() => {
        apiRef.current = api;
    }, [api]);

    return apiRef;
};
