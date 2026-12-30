import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Color, PlaneGeometry, ShaderMaterial } from "three";

import { SINK_FRAGMENT_SHADER, SINK_LOOKS, SINK_VERTEX_SHADER, sinkInk } from "./sinkLook";

import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";

const quad = new PlaneGeometry(2, 2);
/** After the territories (-100), before the links (-1): both keep their place under the notes. */
const RENDER_ORDER = -90;
/** How fast a sink warms up under the pointer: most of the way in a tenth of a second. */
const HOT_PER_SECOND = 14;

interface SemanticSinkDiscProps {
  radius: number;
  color: number;
  hot: boolean;
  selected: boolean;
  empty: boolean;
}

/** The sink itself, drawn flat behind the notes (`sinkLook.ts`). It is never a pick target. */
export const SemanticSinkDisc = ({ radius, color, hot, selected, empty }: SemanticSinkDiscProps) => {
  const theme = useSceneTheme();
  const material = useMemo(
    () =>
      new ShaderMaterial({
        vertexShader: SINK_VERTEX_SHADER,
        fragmentShader: SINK_FRAGMENT_SHADER,
        uniforms: {
          uRadius: { value: 1 },
          uInk: { value: new Color() },
          uRimInk: { value: new Color() },
          uFill: { value: 0 },
          uEdgeFill: { value: 0 },
          uRim: { value: 0 },
          uRing: { value: 0 },
          uHot: { value: 0 },
          uEmpty: { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    [],
  );
  useEffect(() => () => { material.dispose(); }, [material]);

  useEffect(() => {
    const { uniforms } = material;
    const look = SINK_LOOKS[theme.name];
    const ink = sinkInk(color, theme.name);
    uniforms.uRadius.value = radius;
    (uniforms.uInk.value as Color).set(ink);
    (uniforms.uRimInk.value as Color).set(selected ? theme.signal : ink);
    uniforms.uFill.value = look.fill;
    uniforms.uEdgeFill.value = look.edgeFill;
    uniforms.uRim.value = look.rim;
    uniforms.uRing.value = look.ring;
    uniforms.uEmpty.value = empty ? 1 : 0;
    renderQueue.requestFrame("semantic-sink-look");
  }, [material, radius, color, selected, empty, theme]);

  const target = useRef(0);
  useEffect(() => {
    target.current = hot || selected ? 1 : 0;
    renderQueue.requestFrame("semantic-sink-hot");
  }, [hot, selected]);
  useFrame((_state, delta) => {
    const at = material.uniforms.uHot;
    const left = target.current - (at.value as number);
    if (left === 0) return;
    at.value = Math.abs(left) < 0.02 ? target.current : (at.value as number) + left * Math.min(1, delta * HOT_PER_SECOND);
    renderQueue.requestFrame("semantic-sink-hot");
  });

  if (radius <= 0) return null;
  return <mesh geometry={quad} material={material} renderOrder={RENDER_ORDER} frustumCulled={false} raycast={() => null} />;
};
