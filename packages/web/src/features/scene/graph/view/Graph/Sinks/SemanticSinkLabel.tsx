import { Billboard, Text } from "@react-three/drei";
import React, { Suspense, useEffect, useMemo } from "react";
import { MeshBasicMaterial, PlaneGeometry } from "three";

import { LABEL_FONT_URL, labelText } from "../labelFont";

import {
  SCENE_BACKGROUND_COLOR,
  SCENE_HIGHLIGHT_INK_COLOR,
  SCENE_LABEL_TEXT_COLOR,
} from "@/features/scene/canvas/sceneTheme";

/** The label pill's fill opacity; the paper shows through the rest. */
const PILL_OPACITY = 0.82;

const rgbOf = (hex: number) => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const channelToLinear = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (rgb: readonly number[]) =>
  0.2126 * channelToLinear(rgb[0]!) + 0.7152 * channelToLinear(rgb[1]!) + 0.0722 * channelToLinear(rgb[2]!);
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * Ink or paper text for a sink label (#128): the sink's colour is the viewer's
 * choice and can be light or dark, so the text takes whichever of ink and paper
 * stands further off the pill as drawn (the colour at `PILL_OPACITY` over the paper).
 */
export const sinkLabelTextColor = (background: number): string => {
  const paper = rgbOf(parseInt(SCENE_BACKGROUND_COLOR.slice(1), 16));
  const pill = luminance(rgbOf(background).map((c, i) => c * PILL_OPACITY + paper[i]! * (1 - PILL_OPACITY)));
  const ink = luminance(rgbOf(parseInt(SCENE_LABEL_TEXT_COLOR.slice(1), 16)));
  const light = luminance(rgbOf(parseInt(SCENE_HIGHLIGHT_INK_COLOR.slice(1), 16)));
  return contrast(ink, pill) >= contrast(light, pill) ? SCENE_LABEL_TEXT_COLOR : SCENE_HIGHLIGHT_INK_COLOR;
};

export const SemanticSinkLabel = React.memo(({
  label,
  color,
}: {
  label: string;
  color: number;
}) => {
  const displayLabel = label.length > 28 ? `${label.slice(0, 25)}...` : label;
  const fontSize = 22;
  const padding = 8;
  const backgroundGeometry = useMemo(() => {
    const width = Math.max(
      88,
      displayLabel.length * fontSize * 0.52 + padding * 2,
    );
    return new PlaneGeometry(width, fontSize + padding * 2);
  }, [displayLabel, fontSize]);
  const backgroundMaterial = useMemo(
    () =>
      new MeshBasicMaterial({
        color,
        transparent: true,
        opacity: PILL_OPACITY,
        depthWrite: false,
        depthTest: false,
      }),
    [color],
  );
  const textMaterial = useMemo(
    () =>
      new MeshBasicMaterial({
        color: sinkLabelTextColor(color),
        depthWrite: false,
        depthTest: false,
      }),
    [color],
  );

  useEffect(() => () => { backgroundGeometry.dispose(); }, [backgroundGeometry]);
  useEffect(() => () => { backgroundMaterial.dispose(); }, [backgroundMaterial]);
  useEffect(() => () => { textMaterial.dispose(); }, [textMaterial]);

  return (
    <group raycast={() => null}>
      <Billboard>
        <mesh
          geometry={backgroundGeometry}
          material={backgroundMaterial}
          position={[0, 0, -0.01]}
          renderOrder={98}
          raycast={() => null}
        />
        <Suspense fallback={null}>
          <Text
            renderOrder={99}
            font={LABEL_FONT_URL}
            anchorX="center"
            anchorY="middle"
            fontSize={fontSize}
            material={textMaterial}
            raycast={() => null}
          >
            {labelText(displayLabel)}
          </Text>
        </Suspense>
      </Billboard>
    </group>
  );
});

SemanticSinkLabel.displayName = "SemanticSinkLabel";
