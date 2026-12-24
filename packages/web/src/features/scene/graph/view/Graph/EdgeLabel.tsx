import { Billboard, Text } from "@react-three/drei";
import { Suspense, useEffect, useMemo, type Ref } from "react";
import type { Group, Vector3 } from "three";
import { MeshBasicMaterial } from "three";

import { LABEL_FONT_URL, labelText } from "./labelFont";

import { bindSceneThemeColors, currentSceneTheme, useSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { getHost } from "@/shared/host/currentHost";

/** A relation name is small and muted: it reads as a note on the line, not a second node label. */
export const EDGE_LABEL_FONT_SIZE = 14;
/** The halo that keeps the muted text legible over a line, a thin paper outline (not a box). */
export const EDGE_LABEL_OUTLINE_WIDTH = "14%";

/**
 * Obsidian names every note on a path, so there a relation name draws above the links (-1) and
 * under the dots and node names (1 and up). Elsewhere it stays on top of them.
 */
export const edgeLabelRenderOrder = (): number => (getHost().preferredLayout === "thin" ? 0 : 100);

interface EdgeLabelProps {
    label: string;
    /** Where it sits. Left out when the owner moves the group itself every frame (`groupRef`). */
    position?: Vector3;
    groupRef?: Ref<Group>;
}

/** The name of a link (a path's hop, a hovered link): muted text with a paper halo, no filled box. */
export const EdgeLabel = ({ label, position, groupRef }: EdgeLabelProps) => {
    const theme = useSceneTheme();
    const textMaterial = useMemo(
        () =>
            new MeshBasicMaterial({
                color: currentSceneTheme().label.textSecondary,
                transparent: true,
                depthWrite: false,
                depthTest: false,
            }),
        []
    );

    // Each label owns its material; free it when the label goes.
    useEffect(() => () => textMaterial.dispose(), [textMaterial]);

    // Light or dark (#131): the muted step of the label text, kept in step with the theme.
    useEffect(
        () => bindSceneThemeColors([[textMaterial, (next) => next.label.textSecondary]], "scene-theme-edge-label"),
        [textMaterial]
    );

    return (
        <group ref={groupRef} position={position}>
            <Billboard>
                <Suspense fallback={null}>
                    <Text
                        renderOrder={edgeLabelRenderOrder()}
                        font={LABEL_FONT_URL}
                        anchorX="center"
                        anchorY="middle"
                        fontSize={EDGE_LABEL_FONT_SIZE}
                        outlineWidth={EDGE_LABEL_OUTLINE_WIDTH}
                        outlineColor={theme.background}
                        material={textMaterial}
                    >
                        {labelText(label)}
                    </Text>
                </Suspense>
            </Billboard>
        </group>
    );
};
