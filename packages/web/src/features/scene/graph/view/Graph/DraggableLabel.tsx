import { Billboard, Text } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from "react";
import type { Group} from "three";
import { MeshBasicMaterial, Vector3 } from "three";

import { LabelDescriptionPill } from "./LabelDescriptionPill";
import { LABEL_FONT_URL, labelText } from "./labelFont";
import { LabelHitArea } from "./LabelHitArea";
import { type TroikaTextMesh, useGlassPillGeometries } from "./labelPill";
import {
  BACKGROUND_BASE_OPACITY,
  BORDER_BASE_OPACITY,
  LABEL_FONT_SIZE,
  LABEL_GLYPH_WIDTH,
  LABEL_LINE_HEIGHT,
  LABEL_MAX_TEXT_WIDTH,
  LABEL_PADDING_X,
  LABEL_PADDING_Y,
  MIN_DISTANCE_OPACITY,
  OPACITY_FALLOFF_FAR,
  OPACITY_FALLOFF_NEAR,
  LINK_NAME_OPACITY,
  NUMBERED_BACKGROUND_OPACITY,
  TEXT_BASE_OPACITY,
  labelZoomScale,
} from "./labelStyle";
import { worldUnitsPerScreenPixel } from "./screenScale";

import { useInteractionBinderFactory } from "@/features/interaction/hooks";
import {
  createNodeTarget,
  createNodeTargetFromArgs,
} from "@/features/interaction/utils";
import { bindSceneThemeColors, currentSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import { clamp } from "@/shared/lib/math";
import { useHostShownStore } from "@/shared/store/hostShownStore";
import type { LabelEntry } from "@/shared/store/labelStore";

interface DraggableLabelProps {
  label: LabelEntry;
  node: SimulationNode;
}

const getNodeTargetFromArgs = createNodeTargetFromArgs();

// Wraps a label with drag gesture handling; each label gets its own useGesture hook instance, position is managed by the parent Group in LabelInjector.
export const DraggableLabel = ({ label, node }: DraggableLabelProps) => {
  const baseTarget = useMemo(() => createNodeTarget(node), [node]);
  const handlers = useInteractionBinderFactory({
    target: baseTarget,
    bindArg: node,
    getTargetFromArgs: getNodeTargetFromArgs,
    lockReasonPrefix: "entity-interaction",
  });

  // Geometry below is built at local scale 1; this component's own root `groupRef` group
  // applies a second, multiplicative zoom-clamp scale on top of LabelInjector's parent
  // wrapper scale (parent.scale * this.scale), since LabelInjector never touches this group.
  // The pill's metrics are shared with the label budget, which estimates each label's box from them.
  const fontSize = LABEL_FONT_SIZE;

  // "Glass pill" styling (world units, proportional to fontSize)
  const paddingX = LABEL_PADDING_X;
  const paddingY = LABEL_PADDING_Y;
  const cornerRadius = 8;
  const borderWidth = 1.2;

  // Wrap long labels onto multiple lines instead of one runaway line.
  const maxTextWidth = LABEL_MAX_TEXT_WIDTH;

  // Pre-layout estimate is only a fallback until troika's onSync lands with measured bounds.
  const estimatedTextWidth = label.label.length * fontSize * LABEL_GLYPH_WIDTH;
  const [textBounds, setTextBounds] = useState<{ w: number; h: number } | null>(
    null,
  );
  const handleTextSync = useCallback((mesh: TroikaTextMesh) => {
    const bounds = mesh.textRenderInfo?.blockBounds;
    if (!bounds) return;
    const w = bounds[2] - bounds[0];
    const h = bounds[3] - bounds[1];
    setTextBounds((prev) =>
      prev && Math.abs(prev.w - w) < 0.5 && Math.abs(prev.h - h) < 0.5
        ? prev
        : { w, h },
    );
  }, []);

  const measuredTextWidth = textBounds?.w ?? Math.min(estimatedTextWidth, maxTextWidth);
  const measuredTextHeight = textBounds?.h ?? fontSize * LABEL_LINE_HEIGHT;

  const backgroundWidth = measuredTextWidth + paddingX * 2;
  const backgroundHeight = measuredTextHeight + paddingY * 2;

  // Rounded-rect background pill + thin border ring, shared with LabelDescriptionPill.
  const { backgroundGeometry, borderGeometry } = useGlassPillGeometries(
    backgroundWidth,
    backgroundHeight,
    cornerRadius,
    borderWidth,
  );

  // `userData.baseOpacity` is the settled opacity LabelInjector's spawn fade multiplies by t;
  // this component is its only writer, LabelInjector only reads it and writes `.opacity`.
  const backgroundMaterial = useMemo(() => {
    const m = new MeshBasicMaterial({
      // The pill fill, from the active theme (kept in step below).
      color: currentSceneTheme().label.background,
      transparent: true,
      opacity: BACKGROUND_BASE_OPACITY,
      depthWrite: false,
      depthTest: false,
    });
    m.userData.baseOpacity = BACKGROUND_BASE_OPACITY;
    return m;
  }, []);
  const borderMaterial = useMemo(() => {
    const m = new MeshBasicMaterial({
      // At-rest chrome that stands off the canvas, from the active theme.
      color: currentSceneTheme().label.border,
      transparent: true,
      opacity: BORDER_BASE_OPACITY,
      depthWrite: false,
      depthTest: false,
    });
    m.userData.baseOpacity = BORDER_BASE_OPACITY;
    return m;
  }, []);
  const textMaterial = useMemo(() => {
    const m = new MeshBasicMaterial({
      // Label text, from the active theme.
      color: currentSceneTheme().label.text,
      transparent: true,
      opacity: TEXT_BASE_OPACITY,
      depthWrite: false,
      depthTest: false,
    });
    m.userData.baseOpacity = TEXT_BASE_OPACITY;
    return m;
  }, []);

  // One note and its links in the plugin's pane: its name in full ink and its links' a step lighter,
  // however far the camera stands in a narrow pane.
  const shownAs = useHostShownStore(({ subject }) => (subject === null ? null : subject === node.id ? "subject" : "link"));

  // Light or dark (#131): the pill, its border and its text follow the scene theme in place.
  useEffect(
    () =>
      bindSceneThemeColors(
        [
          [backgroundMaterial, (theme) => theme.label.background],
          [borderMaterial, (theme) => theme.label.border],
          [textMaterial, (theme) => (shownAs === "subject" ? theme.ink : theme.label.text)],
        ],
        "scene-theme-labels",
      ),
    [backgroundMaterial, borderMaterial, textMaterial, shownAs],
  );

  // Materials the spawn fade drives, exposed to LabelInjector via the inner group's userData.
  const spawnMaterials = useMemo(
    () => [textMaterial, backgroundMaterial, borderMaterial],
    [textMaterial, backgroundMaterial, borderMaterial],
  );

  // A numbered name draws over the links' names (`edgeLabelRenderOrder`), which would cross it out.
  const order = label.numbered ? 100 : 0;

  // Scratch Vector3 allocated once here, never inside the frame loop below.
  const groupRef = useRef<Group>(null);
  const scratchWorldPosition = useRef(new Vector3()).current;

  // Visibility is owned entirely by LabelInjector (the label budget and its outer group);
  // this callback only sizes and fades, and never hides a label.
  useFrame(({ camera, size }) => {
    const group = groupRef.current;
    if (!group) return;

    // `matrixWorld` is recomputed by three.js after every useFrame callback this tick, so
    // this reads one tick behind the node's true position; imperceptible and accepted rather
    // than duplicating LabelInjector's placement logic here.
    group.getWorldPosition(scratchWorldPosition);
    const distance = camera.position.distanceTo(scratchWorldPosition);

    const worldUnitsPerPixel = worldUnitsPerScreenPixel(camera, distance, size.height);
    group.scale.setScalar(labelZoomScale(worldUnitsPerPixel));

    const distanceOpacity =
      shownAs === "link" && !label.numbered
        ? LINK_NAME_OPACITY
        : label.numbered || shownAs === "subject" || distance <= OPACITY_FALLOFF_NEAR
        ? 1
        : distance >= OPACITY_FALLOFF_FAR
          ? MIN_DISTANCE_OPACITY
          : clamp(
              1 -
                ((distance - OPACITY_FALLOFF_NEAR) /
                  (OPACITY_FALLOFF_FAR - OPACITY_FALLOFF_NEAR)) *
                  (1 - MIN_DISTANCE_OPACITY),
              MIN_DISTANCE_OPACITY,
              1,
            );
    // Mutates the same `baseOpacity` field LabelInjector's spawn fade reads each tick, so the
    // two effects compose instead of racing.
    textMaterial.userData.baseOpacity = TEXT_BASE_OPACITY * distanceOpacity;
    backgroundMaterial.userData.baseOpacity =
      (label.numbered ? NUMBERED_BACKGROUND_OPACITY : BACKGROUND_BASE_OPACITY) * distanceOpacity;
    borderMaterial.userData.baseOpacity = BORDER_BASE_OPACITY * distanceOpacity;
  });

  return (
    <group
      ref={groupRef}
      {...handlers}
      // The pill's measured size (label units): LabelInjector keeps a pinned label whole with it.
      userData={{ isLabelOverlay: true, spawnMaterials, pillWidth: backgroundWidth, pillHeight: backgroundHeight }}
    >
      <Billboard>
        {/* Border ring behind the pill */}
        <mesh
          geometry={borderGeometry}
          material={borderMaterial}
          position={[0, 0, -0.02]}
          renderOrder={order + 1}
        />
        {/* Translucent rounded pill positioned slightly behind the text */}
        <mesh
          geometry={backgroundGeometry}
          material={backgroundMaterial}
          position={[0, 0, -0.01]}
          renderOrder={order + 2}
        />
        <Suspense fallback={null}>
          <Text
            renderOrder={order + 3}
            font={LABEL_FONT_URL}
            anchorX="center"
            anchorY="middle"
            fontSize={fontSize}
            maxWidth={maxTextWidth}
            textAlign="center"
            material={textMaterial}
            onSync={handleTextSync}
          >
            {labelText(label.label)}
          </Text>
        </Suspense>
        {/* Mounts unconditionally (renders null un-hovered) to keep its hover subscription identical. */}
        <LabelDescriptionPill
          nodeId={node.id}
          numbered={label.numbered}
          anchorWidth={backgroundWidth}
          anchorHeight={backgroundHeight}
          fontSize={fontSize}
          paddingX={paddingX}
          paddingY={paddingY}
          cornerRadius={cornerRadius}
          borderWidth={borderWidth}
        />
      </Billboard>
      <LabelHitArea scale={1} fontSize={fontSize} />
    </group>
  );
};
