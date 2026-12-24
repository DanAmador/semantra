import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Mesh, Scene } from "three";

import { decodeNodeSlotFromPixel } from "../../Nodes/InstancedNodesPickingMaterial";
import { BatchedEdgesPickingMaterial } from "../BatchedEdgesPickingMaterial";
import { clearlyNearestSlot, EDGE_PICK_REACH_PX } from "../edgePickWindow";
import { EdgeState } from "../edgeConstants";

import type { EdgeBufferApi } from "./useEdgeBuffers";

import { useGraphStore } from "@/entities/brain/store";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { useEdgePickStore } from "@/features/interaction/state/edgePickStore";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useGraphVisualRuntime } from "@/features/scene/graph/runtime/GraphVisualRuntime";
import {
  useCameraMoved,
  useCanvasPointerTracker,
  useGpuPixelReader,
} from "@/features/scene/graph/view/Graph/hoverPickingKit";
import { useLabelStore } from "@/shared/store/labelStore";

const EDGE_PICK_INTERVAL_MS = 75;

export const useEdgeGpuPicking = (bufferApi: EdgeBufferApi) => {
    const { nodeGpuPoolRef } = useGraphRenderRuntime();
    const { accumulatorRef } = useGraphVisualRuntime();

    const getThree = useThree((state) => state.get);

    const pickingScene = useMemo(() => new Scene(), []);
    const pickingMaterial = useMemo(() => new BatchedEdgesPickingMaterial(), []);

    const { readAt, readAround } = useGpuPixelReader(pickingScene);

    // The picking pass draws the edges' own geometry with the picking material. A grown buffer
    // is a new geometry, so each pick points the mesh at the current one.
    const pickingMesh = useMemo(() => {
        const mesh = new Mesh(bufferApi.geometry, pickingMaterial);
        mesh.frustumCulled = false;
        pickingScene.add(mesh);
        return mesh;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pickingScene, pickingMaterial]);

    // Edge hover only arms a pick while edge-label-on-hover is on.
    const needsPickRef = useRef(false);
    const lastPickAtRef = useRef(0);
    // Re-pick on camera motion too, or a wheel-zoom leaves a stale edge label.
    const cameraMoved = useCameraMoved();

    const { isOverRef, mousePosRef, originRef } = useCanvasPointerTracker({
        onOverChange: (over) => {
            if (!over) {
                needsPickRef.current = false;
                // Leaving the canvas ends any held edge hover.
                useHoverStore.getState().setHoveredEdge(null);
            }
        },
        onMove: () => {
            if (useLabelStore.getState().showEdgeLabelsOnHover) {
                needsPickRef.current = true;
                renderQueue.requestFrame("edge-picking-pointermove");
            }
        },
    });

    /**
     * The visible (undimmed) connection under a point, in client pixels: null for none,
     * undefined when the point is off the canvas. `clearly` answers only for a link that is
     * clearly the nearest thing there (`clearlyNearestSlot`), for the right-click's menu.
     */
    const pickAt = (clientX: number, clientY: number, clearly = false): string | null | undefined => {
        pickingMesh.geometry = bufferApi.geometry;
        // Sync uniforms from main material
        const pool = nodeGpuPoolRef.current;
        pickingMaterial.uniforms.nodePositionTexture.value = pool.positionTexture;
        pickingMaterial.uniforms.nodeTextureSize.value = pool.textureSize;
        // Links bundle as drawn: the same Group table and strength as the visible material.
        pickingMaterial.uniforms.groupTable.value = bufferApi.material.uniforms.groupTable.value;
        pickingMaterial.uniforms.bundling.value = bufferApi.material.uniforms.bundling.value;
        pickingMaterial.uniforms.groupedLinks.value = bufferApi.material.uniforms.groupedLinks.value;
        // A route is picked as wide as it draws: the same floor and band, in the same pixels.
        pickingMaterial.uniforms.viewportHeight.value = bufferApi.material.uniforms.viewportHeight.value;
        pickingMaterial.uniforms.routeFloorPx.value = bufferApi.material.uniforms.routeFloorPx.value;
        pickingMaterial.uniforms.routeOutlinePx.value = bufferApi.material.uniforms.routeOutlinePx.value;

        // For the right-click, links are as thin on screen as they look, so distance means something.
        pickingMaterial.uniforms.screenHeight.value = clearly ? getThree().size.height : 0;

        // Same base-256 RGB slot encoding as the node picker (SLOT_RGB_ENCODE_GLSL).
        let slotIndex: number | null;
        if (clearly) {
            const around = readAround(clientX, clientY, originRef.current, EDGE_PICK_REACH_PX);
            if (around === null) return undefined;
            slotIndex = clearlyNearestSlot((dx, dy) => {
                const pixel = around(dx, dy);
                return pixel ? decodeNodeSlotFromPixel(pixel) : null;
            });
        } else {
            const pixel = readAt(clientX, clientY, originRef.current);
            if (pixel === null) return undefined;
            slotIndex = decodeNodeSlotFromPixel(pixel);
        }
        if (slotIndex === null) return null;
        const edgeId = bufferApi.manager.getEdgeIdByIndex(slotIndex);
        if (!edgeId) return null;

        const accumulator = accumulatorRef.current;
        if (accumulator.getEdgeVisualState(edgeId) === EdgeState.DIMMED) return null;
        const brain = useGraphStore.getState().brain;
        try {
            const [source, target] = brain.graph.extremities(edgeId);
            if (
                accumulator.getNodeVisualState(String(source)) === "dimmed" ||
                accumulator.getNodeVisualState(String(target)) === "dimmed"
            ) {
                return null;
            }
        } catch {
            // Extremities lookup could fail if graph topology is in transition
        }
        return edgeId;
    };

    useFrame(() => {
        // A right press asked what is under it (the relation menu): answer once, whatever the
        // hover setting, before the button comes up.
        const pending = useEdgePickStore.getState().pending;
        if (pending) {
            useEdgePickStore.getState().resolve(pickAt(pending.clientX, pending.clientY, true) ?? null);
        }

        if (!isOverRef.current) {
            return;
        }
        // Call every frame (not behind the trigger short-circuit) so the camera
        // snapshot stays current.
        const movedThisFrame = cameraMoved();
        if (!useLabelStore.getState().showEdgeLabelsOnHover) {
            useHoverStore.getState().setHoveredEdge(null);
            return;
        }
        // Latch a camera move so it survives the throttle window below, instead of being
        // dropped and leaving a stale label.
        if (movedThisFrame) {
            needsPickRef.current = true;
        }
        if (!needsPickRef.current) {
            return;
        }
        if (useHoverStore.getState().hoveredNodeIds.size > 0) {
            needsPickRef.current = false;
            useHoverStore.getState().setHoveredEdge(null);
            return;
        }

        const now = performance.now();
        if (now - lastPickAtRef.current < EDGE_PICK_INTERVAL_MS) {
            renderQueue.requestFrame("edge-picking-throttle");
            return;
        }
        lastPickAtRef.current = now;

        needsPickRef.current = false;

        // Render the id pass and read the pixel under the cursor. A null read
        // means the cursor is off-canvas; leave any held hover as-is.
        const picked = pickAt(mousePosRef.current.x, mousePosRef.current.y);
        if (picked === undefined) return;
        useHoverStore.getState().setHoveredEdge(picked);
    });

    useEffect(() => {
        return () => {
            pickingMaterial.dispose();
            pickingScene.remove(pickingMesh);
        };
    }, [pickingMaterial, pickingMesh, pickingScene]);
};
