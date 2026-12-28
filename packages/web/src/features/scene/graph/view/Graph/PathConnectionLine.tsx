import { Line } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type ElementRef } from "react";
import type {
  Group,
  Sprite,
} from "three";
import {
  CanvasTexture,
  Color,
  NormalBlending,
  SRGBColorSpace,
  Vector3,
} from "three";

import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { renderQueue } from "@/features/scene/canvas/render/renderQueue";
import {
  SCENE_HIGHLIGHT_COLOR,
  SCENE_SELECTION_COLOR,
} from "@/features/scene/canvas/sceneTheme";
import { useGraphRenderRuntime } from "@/features/scene/graph/runtime/GraphRenderRuntime";
import { newElement } from "@/shared/lib/dom";

// Interactive "draw a path" rubber-band overlay: not a graphology node/edge, it reads the start node's position + live pointer and mutates only its own geometry/material in useFrame. Tip snaps to the "armed" signal when hovering another node, signaling "release to connect".

// Paper and ink (#128): true colours, no bloom boost, blended normally (adding
// colour to the paper only pushes it toward white).
const EMISSIVE_MULT = 1;

/** The rubber band's look: an ink dashed line and anchor, a signal tip when armed. */
export const PATH_CONNECTION_LOOK = {
  lineArmed: new Color(SCENE_SELECTION_COLOR).multiplyScalar(EMISSIVE_MULT),
  tipDefault: new Color(SCENE_HIGHLIGHT_COLOR).multiplyScalar(EMISSIVE_MULT),
  tipArmed: new Color(SCENE_SELECTION_COLOR).multiplyScalar(EMISSIVE_MULT),
  // Ink to ink-3, as linear RGB vertex colours along the line.
  gradientStart: [0.008, 0.007, 0.005] as [number, number, number],
  gradientEnd: [0.1, 0.09, 0.07] as [number, number, number],
  blending: NormalBlending,
} as const;

const COLOR_LINE_ARMED = PATH_CONNECTION_LOOK.lineArmed;
const COLOR_TIP_DEFAULT = PATH_CONNECTION_LOOK.tipDefault;
const COLOR_TIP_ARMED = PATH_CONNECTION_LOOK.tipArmed;
const GRADIENT_START = PATH_CONNECTION_LOOK.gradientStart;
const GRADIENT_END = PATH_CONNECTION_LOOK.gradientEnd;
const INIT_POINTS: [number, number, number][] = [
  [0, 0, 0],
  [0, 0, 0],
];

// --- reused scratch objects (no per-frame allocation) ---
const START = new Vector3();
const END = new Vector3();
const POSITIONS = new Float32Array(6);

/** A soft radial sprite texture for the endpoint dots (built once): neutral, so the sprite colour decides. */
const makeGlowTexture = (): CanvasTexture => {
  const size = 128;
  const canvas = newElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.85)");
  g.addColorStop(0.6, "rgba(255,255,255,0.25)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
};

export const PathConnectionLine = () => {
  // Subscribe to the gesture flags only; these flip rarely (not per-frame).
  const isActive = useInteractivePathStore((s) => s.isActive);
  const startNodeId = useInteractivePathStore((s) => s.startNodeId);

  const { nodeGpuPoolRef } = useGraphRenderRuntime();

  const groupRef = useRef<Group>(null);
  const lineRef = useRef<ElementRef<typeof Line>>(null);
  const tipGlowRef = useRef<Sprite>(null);
  const anchorGlowRef = useRef<Sprite>(null);
  const configuredRef = useRef(false);

  const glowTexture = useMemo(() => makeGlowTexture(), []);

  useEffect(() => {
    if (!isActive) return;

    // Wake up the continuous render loop
    renderQueue.setContinuous("path-connection", true);
    return () => {
      renderQueue.setContinuous("path-connection", false);
    };
  }, [isActive]);

  useFrame((state, delta) => {
    const group = groupRef.current;
    const line = lineRef.current;
    if (!group || !line) return;

    const pool = nodeGpuPoolRef.current;
    const startSlot = isActive && startNodeId ? pool.getSlot(startNodeId) : undefined;
    if (!isActive || startSlot === undefined) {
      if (group.visible) group.visible = false;
      return;
    }

    // Snap target: the first hovered node that isn't the start node.
    const hovered = useHoverStore.getState().hoveredNodeIds;
    let snapSlot: number | undefined = undefined;
    for (const id of hovered) {
      if (id === startNodeId) continue;
      const slot = pool.getSlot(id);
      if (slot !== undefined) {
        snapSlot = slot;
        break;
      }
    }

    // Only display the path when hovering/highlighting another node (snapSlot is found)
    if (snapSlot === undefined) {
      if (group.visible) group.visible = false;
      return;
    }
    group.visible = true;

    // One-time material setup: draw on top of the scene, blended normally over the paper.
    const material = line.material;
    if (!configuredRef.current) {
      material.transparent = true;
      material.depthTest = false;
      material.depthWrite = false;
      material.blending = PATH_CONNECTION_LOOK.blending;
      material.toneMapped = false;
      line.renderOrder = 9999;
      if (tipGlowRef.current) tipGlowRef.current.renderOrder = 10000;
      if (anchorGlowRef.current) anchorGlowRef.current.renderOrder = 10000;
      configuredRef.current = true;
    }

    const poolData = pool.positionData;
    const startOffset = startSlot * 4;
    START.set(
      poolData[startOffset] ?? 0,
      poolData[startOffset + 1] ?? 0,
      poolData[startOffset + 2] ?? 0
    );

    const snapOffset = snapSlot * 4;
    END.set(
      poolData[snapOffset] ?? 0,
      poolData[snapOffset + 1] ?? 0,
      poolData[snapOffset + 2] ?? 0
    );

    // --- line geometry (2 points) ---
    POSITIONS[0] = START.x;
    POSITIONS[1] = START.y;
    POSITIONS[2] = START.z;
    POSITIONS[3] = END.x;
    POSITIONS[4] = END.y;
    POSITIONS[5] = END.z;
    line.geometry.setPositions(POSITIONS);
    line.computeLineDistances();

    // --- flowing dashes: constant dash count regardless of length, animate offset ---
    const segLen = START.distanceTo(END);
    const unit = Math.max(segLen / 16, 1e-3);
    material.dashSize = unit * 0.6;
    material.gapSize = unit * 0.4;
    material.dashOffset -= delta * unit * 12; // flow toward the cursor tip
    material.color.copy(COLOR_LINE_ARMED);
    material.opacity = 1;

    // --- glows ---
    const pulse = 1 + 0.25 * Math.sin(state.clock.elapsedTime * 6);
    const tip = tipGlowRef.current;
    if (tip) {
      tip.position.copy(END);
      const tipScale = 3.0 * pulse;
      tip.scale.set(tipScale, tipScale, 1);
      (tip.material).color.copy(COLOR_TIP_ARMED);
    }
    const anchor = anchorGlowRef.current;
    if (anchor) {
      anchor.position.copy(START);
      const anchorScale = 1.5 * pulse;
      anchor.scale.set(anchorScale, anchorScale, 1);
    }

    // frameloop is "demand"; keep animating while the gesture is live.
    state.invalidate();
  });

  return (
    <group ref={groupRef} visible={false}>
      <Line
        ref={lineRef}
        points={INIT_POINTS}
        vertexColors={[GRADIENT_START, GRADIENT_END]}
        lineWidth={3.5}
        dashed
        transparent
        raycast={() => null}
      />
      <sprite ref={anchorGlowRef} raycast={() => null}>
        <spriteMaterial
          map={glowTexture}
          color={COLOR_TIP_DEFAULT}
          transparent
          depthTest={false}
          depthWrite={false}
          blending={PATH_CONNECTION_LOOK.blending}
          toneMapped={false}
        />
      </sprite>
      <sprite ref={tipGlowRef} raycast={() => null}>
        <spriteMaterial
          map={glowTexture}
          color={COLOR_TIP_DEFAULT}
          transparent
          depthTest={false}
          depthWrite={false}
          blending={PATH_CONNECTION_LOOK.blending}
          toneMapped={false}
        />
      </sprite>
    </group>
  );
};
