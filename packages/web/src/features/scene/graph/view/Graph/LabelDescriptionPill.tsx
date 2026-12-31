import { Text } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Group, MeshBasicMaterial } from "three";

import { projectScreenBox, setHoveredNameBox } from "./hoveredNameBoxes";
import { LABEL_FONT_URL, labelText } from "./labelFont";
import { type TroikaTextMesh, useGlassPillGeometries } from "./labelPill";

import { useGraphStore } from "@/entities/brain/store";
import type { NodeAttributesUpdatedPayload } from "@/entities/brain/store/graphEventDispatcher";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { importedFullName } from "@/entities/query/lib/importedConnector/fullName";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { bindSceneThemeColors, currentSceneTheme, useSceneTheme } from "@/features/scene/canvas/useSceneTheme";

interface LabelDescriptionPillProps {
  nodeId: string;
  /** A line of an Ask answer's list: Group names keep clear of its name without a hover too. */
  numbered?: boolean;
  /** The main label pill's measured background size, in world units. */
  anchorWidth: number;
  anchorHeight: number;
  /** The main label's font size; the description reads at 0.56× of it. */
  fontSize: number;
  paddingX: number;
  paddingY: number;
  cornerRadius: number;
  borderWidth: number;
}

// Hover-time metadata sub-line below the main label pill; mounts unconditionally (returns null while un-hovered) to keep its hover subscription stable, and is excluded from DraggableLabel's useFrame loop.
export const LabelDescriptionPill = ({
  nodeId,
  numbered = false,
  anchorWidth,
  anchorHeight,
  fontSize,
  paddingX,
  paddingY,
  cornerRadius,
  borderWidth,
}: LabelDescriptionPillProps) => {
  // The `node` prop's projection snapshot only rebuilds on topology changes, so
  // `node.properties` can go stale; read the description live from the brain instead,
  // only while hovered (no subscription cost otherwise).
  const isHovered = useHoverStore((state) => state.hoveredNodeIds.has(nodeId));
  const [descriptionVersion, setDescriptionVersion] = useState(0);

  const description = useMemo(() => {
    if (!isHovered) return undefined;
    const brain = useGraphStore.getState().brain;
    if (!brain.graph.hasNode(nodeId)) return undefined;
    const attrs = brain.graph.getNodeAttributes(nodeId);
    if (!attrs) return undefined;
    const properties = attrs.properties as { description?: unknown } | undefined;
    // A description, else an imported part's full name when its label is cut at `^` (#138).
    return typeof properties?.description === "string"
      ? properties.description
      : importedFullName(attrs);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- descriptionVersion is a manual re-read trigger, not a data dependency
  }, [isHovered, nodeId, descriptionVersion]);

  // While hovered, subscribe to the brain's `nodeAttributesUpdated` so a post-hover
  // metadata write is reflected without needing to re-hover.
  useEffect(() => {
    if (!isHovered) return;
    const brain = useGraphStore.getState().brain;
    const handleAttrsUpdated = (payload: NodeAttributesUpdatedPayload) => {
      if (String(payload.key) !== nodeId) return;
      setDescriptionVersion((version) => version + 1);
    };
    brain.on("nodeAttributesUpdated", handleAttrsUpdated);
    return () => {
      brain.off("nodeAttributesUpdated", handleAttrsUpdated);
    };
  }, [isHovered, nodeId]);

  const showDescription = isHovered && Boolean(description);
  // Distinctly smaller than the main label so the two read as a hierarchy.
  const descriptionFontSize = fontSize * 0.56;

  // Sized to the actual laid-out bounds so the wrapped text always fits with no clipping.
  const descMaxWidth = Math.max(anchorWidth * 1.3, 240);
  const [descBounds, setDescBounds] = useState<{ w: number; h: number } | null>(
    null,
  );
  const handleDescSync = useCallback((mesh: TroikaTextMesh) => {
    const bounds = mesh.textRenderInfo?.blockBounds;
    if (!bounds) return;
    const w = bounds[2] - bounds[0];
    const h = bounds[3] - bounds[1];
    setDescBounds((prev) =>
      prev && Math.abs(prev.w - w) < 0.5 && Math.abs(prev.h - h) < 0.5
        ? prev
        : { w, h },
    );
  }, []);
  const descPillWidth =
    (descBounds?.w ?? Math.min(anchorWidth, descMaxWidth)) + paddingX * 2;
  const descPillHeight =
    (descBounds?.h ?? descriptionFontSize * 1.3) + paddingY * 2;

  // Warm-charcoal tinted glass, one ramp step lighter than the main label's pill fill
  // (design.md `--color-surface-2`, an elevated/secondary surface) so it still reads as
  // its own secondary element.
  const descBackgroundMaterial = useMemo(
    () =>
      new MeshBasicMaterial({
        color: currentSceneTheme().label.descriptionBackground,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
        depthTest: false,
      }),
    [],
  );
  const descBorderMaterial = useMemo(
    () =>
      new MeshBasicMaterial({
        // Hover-only panel: design.md "Highlight (query payload / path / hover-preview)".
        color: currentSceneTheme().ink,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        depthTest: false,
      }),
    [],
  );
  // Light or dark (#131): the sub-pill follows the scene theme in place.
  const sceneTheme = useSceneTheme();
  useEffect(
    () =>
      bindSceneThemeColors(
        [
          [descBackgroundMaterial, (theme) => theme.label.descriptionBackground],
          [descBorderMaterial, (theme) => theme.ink],
        ],
        "scene-theme-labels",
      ),
    [descBackgroundMaterial, descBorderMaterial],
  );
  const { backgroundGeometry: descBackgroundGeometry, borderGeometry: descBorderGeometry } =
    useGlassPillGeometries(descPillWidth, descPillHeight, cornerRadius * 0.8, borderWidth);

  if (!isHovered && !numbered) return null;

  return (
    <>
      <HoveredNameBox
        nodeId={nodeId}
        halfWidth={Math.max(anchorWidth, showDescription ? descPillWidth : 0) / 2}
        top={anchorHeight / 2}
        bottom={-anchorHeight / 2 - (showDescription ? 4 + descPillHeight : 0)}
      />
      {showDescription ? (
        <group position={[0, -anchorHeight / 2 - 4 - descPillHeight / 2, 0]}>
          <mesh
            geometry={descBorderGeometry}
            material={descBorderMaterial}
            position={[0, 0, -0.02]}
            renderOrder={1}
          />
          <mesh
            geometry={descBackgroundGeometry}
            material={descBackgroundMaterial}
            position={[0, 0, -0.01]}
            renderOrder={2}
          />
          <Suspense fallback={null}>
            <Text
              renderOrder={3}
              font={LABEL_FONT_URL}
              anchorX="center"
              anchorY="middle"
              fontSize={descriptionFontSize}
              color={sceneTheme.label.textSecondary}
              maxWidth={descMaxWidth}
              textAlign="center"
              onSync={handleDescSync}
            >
              {labelText(description ?? "")}
            </Text>
          </Suspense>
        </group>
      ) : null}
    </>
  );
};

/**
 * Reports where the hovered node's name sits on screen, its label and the pill under it, so the
 * territory names keep clear of it (#224). Mounted only while hovered, or for a
 * numbered name (an Ask answer's list): no frame work otherwise.
 * Sizes are label-local (y up, the label's centre at 0).
 */
const HoveredNameBox = ({
  nodeId,
  halfWidth,
  top,
  bottom,
}: {
  nodeId: string;
  halfWidth: number;
  top: number;
  bottom: number;
}) => {
  const groupRef = useRef<Group>(null);
  useFrame(({ camera, size }) => {
    const group = groupRef.current;
    if (!group) return;
    group.updateWorldMatrix(true, false);
    const box = projectScreenBox(group.matrixWorld, camera, size, { x0: -halfWidth, x1: halfWidth, y0: bottom, y1: top });
    if (setHoveredNameBox(nodeId, box)) renderQueue.requestFrame("hovered-name-box");
  });
  useEffect(
    () => () => {
      if (setHoveredNameBox(nodeId, null)) renderQueue.requestFrame("hovered-name-box");
    },
    [nodeId],
  );
  return <group ref={groupRef} />;
};
