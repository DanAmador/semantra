import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type { Mesh} from "three";
import { BackSide, MeshBasicMaterial, SphereGeometry } from "three";

import { useGraphStore } from "@/entities/brain/store";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import type { SceneTheme } from "@/features/scene/canvas/sceneTheme";
import { bindSceneThemeColors, currentSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { edgeEndsOf } from "@/features/scene/derivation/fold/foldLinkHover";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { useLabelStore } from "@/shared/store/labelStore";

const NODE_RADIUS = 4;
const OUTLINE_RADIUS = NODE_RADIUS * 1.3;

/**
 * The hovered link's endpoint outline is a highlight (design.md, Data colours): the theme's
 * highlight ink, ink on paper and paper on the dark canvas.
 */
export const edgeHoverOutlineColor = (theme: SceneTheme): string => theme.edge.highlight;

/**
 * The outline material, kept on the active theme's highlight across a light/dark switch
 * (audit D8: it was the light ink, set once at mount, so in dark it drew ink on the ink canvas).
 */
export const useEdgeHoverOutlineMaterial = (): MeshBasicMaterial => {
    const material = useMemo(
        () =>
            new MeshBasicMaterial({
                color: edgeHoverOutlineColor(currentSceneTheme()),
                side: BackSide,
                transparent: true,
                opacity: 0.9,
                depthWrite: false,
                depthTest: false,
            }),
        []
    );

    useEffect(
        () => bindSceneThemeColors([[material, edgeHoverOutlineColor]], "scene-theme-edge-hover-outline"),
        [material]
    );

    return material;
};

export const EdgeHoverNodeOutlines = () => {
    const { nodeGpuPoolRef } = useGraphRenderRuntime();

    const geometry = useMemo(() => new SphereGeometry(OUTLINE_RADIUS, 16, 16), []);
    const material = useEdgeHoverOutlineMaterial();

    const srcMeshRef = useRef<Mesh>(null);
    const dstMeshRef = useRef<Mesh>(null);

    useFrame(() => {
        const srcMesh = srcMeshRef.current;
        const dstMesh = dstMeshRef.current;
        if (!srcMesh || !dstMesh) return;

        const { showEdgeLabelsOnHover } = useLabelStore.getState();
        const { hoveredEdgeKeys } = useHoverStore.getState();

        if (!showEdgeLabelsOnHover || hoveredEdgeKeys.size === 0) {
            srcMesh.visible = false;
            dstMesh.visible = false;
            return;
        }

        const edgeKey = [...hoveredEdgeKeys][0];
        const ends = edgeEndsOf(useGraphStore.getState().brain, edgeKey!);
        if (ends === null) {
            srcMesh.visible = false;
            dstMesh.visible = false;
            return;
        }
        const [sourceId, targetId] = ends;

        const pool = nodeGpuPoolRef.current;
        const data = pool.positionData;
        const srcIdx = pool.getSlot(sourceId);
        const dstIdx = pool.getSlot(targetId);

        if (srcIdx === undefined || dstIdx === undefined) {
            srcMesh.visible = false;
            dstMesh.visible = false;
            return;
        }

        srcMesh.position.set(data[srcIdx * 4] ?? 0, data[srcIdx * 4 + 1] ?? 0, data[srcIdx * 4 + 2] ?? 0);
        dstMesh.position.set(data[dstIdx * 4] ?? 0, data[dstIdx * 4 + 1] ?? 0, data[dstIdx * 4 + 2] ?? 0);
        srcMesh.visible = true;
        dstMesh.visible = true;
    });

    useEffect(() => {
        return () => {
            geometry.dispose();
            material.dispose();
        };
    }, [geometry, material]);

    return (
        <>
            <mesh ref={srcMeshRef} geometry={geometry} material={material} visible={false} />
            <mesh ref={dstMeshRef} geometry={geometry} material={material} visible={false} />
        </>
    );
};
