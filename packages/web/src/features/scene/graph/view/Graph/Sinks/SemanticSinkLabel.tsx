import { Billboard, Text } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { CircleGeometry, MeshBasicMaterial, PlaneGeometry, Matrix4, Vector3, type Group, type Mesh } from "three";

import { LABEL_FONT_URL, labelText } from "../labelFont";
import { type TroikaTextMesh, useGlassPillGeometries } from "../labelPill";
import { projectScreenBox } from "../hoveredNameBoxes";
import type { InteractionTarget } from "@/features/interaction/intents";
import { worldUnitsPerScreenPixel } from "../screenScale";

import { MAX_NAME, NAME_WIDTH_SHARE, SINK_DISC_REACH, sinkInk, sinkNameOnScene, sphereOutlineScale } from "./sinkLook";

import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";

/** The pill, in CSS pixels: it keeps this size at every zoom, so a sink can always be read and grabbed. */
const FONT_SIZE = 12;
const HEIGHT = 22;
const PADDING = 8;
const DOT = 3.5;
const DOT_GAP = 6;
const COUNT_GAP = 6;
/** A finger needs more room than the pill gives. */
const HIT_MARGIN = 6;
/** Before troika has measured the text. */
const GLYPH_WIDTH = 0.55;
/** The least of a name that is still worth reading. */
const MIN_NAME = 6;
/** Over a node's own label (1 to 3), under a path's line (9999). */
const RENDER_ORDER = 90;

const dotGeometry = new CircleGeometry(DOT, 20);
const hitGeometry = new PlaneGeometry(1, 1);

const flat = (opacity: number) => new MeshBasicMaterial({ transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false });

const useTextWidth = (text: string) => {
  const [measured, setMeasured] = useState<{ text: string; width: number } | null>(null);
  const onSync = useCallback(
    (mesh: TroikaTextMesh) => {
      const bounds = mesh.textRenderInfo?.blockBounds;
      if (!bounds) return;
      const width = bounds[2] - bounds[0];
      setMeasured((was) => (was?.text === text && Math.abs(was.width - width) < 0.5 ? was : { text, width }));
    },
    [text],
  );
  return [measured?.text === text ? measured.width : text.length * FONT_SIZE * GLYPH_WIDTH, onSync] as const;
};

interface SemanticSinkLabelProps {
  name: string;
  /** How many notes it holds, or a word for why there is no number. Empty shows nothing. */
  count: string;
  color: number;
  radius: number;
  hot: boolean;
  selected: boolean;
  boundsRef: MutableRefObject<InteractionTarget["getScreenBounds"]>;
  handlers: Record<string, (event: ThreeEvent<PointerEvent>) => void>;
}

/**
 * The sink's name, sitting on the top of its rim, and its handle: hover it, drag it, right-click it.
 * The middle of the sink stays free, since its closest note stands there.
 */
export const SemanticSinkLabel = memo(({ name, count, color, radius, hot, selected, handlers, boundsRef }: SemanticSinkLabelProps) => {
  const theme = useSceneTheme();
  const [countWidth, onCountSync] = useTextWidth(count);
  const besidesName = PADDING + DOT * 2 + DOT_GAP + (count ? COUNT_GAP + countWidth : 0) + PADDING;
  // Whole letters only, so a pane being resized does not lay the text out again at every pixel.
  const mostLetters = useThree(({ size }) =>
    Math.min(MAX_NAME, Math.max(MIN_NAME, Math.floor((size.width * NAME_WIDTH_SHARE - besidesName) / (FONT_SIZE * GLYPH_WIDTH)))),
  );
  const shown = sinkNameOnScene(name, mostLetters);
  const [nameWidth, onNameSync] = useTextWidth(labelText(shown));
  const width = besidesName + nameWidth;
  const { backgroundGeometry, borderGeometry } = useGlassPillGeometries(width, HEIGHT, HEIGHT / 2, selected || hot ? 1.75 : 1);
  useEffect(() => () => { backgroundGeometry.dispose(); }, [backgroundGeometry]);
  useEffect(() => () => { borderGeometry.dispose(); }, [borderGeometry]);

  const materials = useMemo(() => ({ fill: flat(0.96), border: flat(1), dot: flat(1), name: flat(1), count: flat(1) }), []);
  useEffect(() => () => { Object.values(materials).forEach((material) => material.dispose()); }, [materials]);
  const ink = sinkInk(color, theme.name);
  materials.fill.color.set(theme.label.background);
  materials.border.color.set(selected ? theme.signal : ink);
  materials.dot.color.set(ink);
  materials.name.color.set(theme.label.text);
  materials.count.color.set(theme.label.textSecondary);

  const groupRef = useRef<Group>(null);
  const hitRef = useRef<Mesh>(null);
  const getThree = useThree((state) => state.get);
  const scratch = useMemo(() => ({ center: new Vector3(), toEye: new Vector3(), right: new Vector3(), up: new Vector3() }), []);
  useFrame(({ camera, size }) => {
    const group = groupRef.current;
    if (!group?.parent) return;
    const { center, toEye, right, up } = scratch;
    group.parent.getWorldPosition(center);
    toEye.copy(camera.position).sub(center);
    const distance = toEye.length();
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    let outline: number | null = 1;
    if ((camera as { isPerspectiveCamera?: boolean }).isPerspectiveCamera) {
      outline = sphereOutlineScale(radius, distance);
      // The same turn as the disc's shader, so the pill stays on the rim at the Scene's edges too.
      right.crossVectors(up, toEye).normalize();
      up.crossVectors(toEye, right).normalize();
    }
    if (outline === null) {
      // From inside the sink. No size rather than not visible: an invisible mesh would still take the pointer.
      group.scale.setScalar(0);
      return;
    }
    group.position.copy(up).multiplyScalar(radius * outline);
    group.scale.setScalar(worldUnitsPerScreenPixel(camera, distance, size.height));
  });

  // Measure the actual name mesh and the disc's shader-facing plane in the same
  // client coordinates as the context-menu pointer. The disc has no CPU mesh
  // bounds of its own: its shader expands a unit quad to the sphere's outline.
  useLayoutEffect(() => {
    boundsRef.current = () => {
      const hit = hitRef.current;
      const group = groupRef.current;
      if (!hit || !group?.parent) return null;
      const { camera, gl, size } = getThree();
      hit.updateWorldMatrix(true, false);
      const label = projectScreenBox(hit.matrixWorld, camera, size, { x0: -0.5, x1: 0.5, y0: -0.5, y1: 0.5 });
      if (!label) return null;
      const { center, right, up } = scratch;
      const outlineRadius = group.position.length();
      const discMatrix = new Matrix4().makeBasis(right, up, new Vector3().crossVectors(right, up)).setPosition(center);
      const reach = outlineRadius * SINK_DISC_REACH;
      const disc = projectScreenBox(discMatrix, camera, size, { x0: -reach, x1: reach, y0: -reach, y1: reach });
      const canvas = gl.domElement.getBoundingClientRect();
      return {
        left: canvas.left + Math.min(label.x0, disc?.x0 ?? label.x0),
        top: canvas.top + Math.min(label.y0, disc?.y0 ?? label.y0),
        right: canvas.left + Math.max(label.x1, disc?.x1 ?? label.x1),
        bottom: canvas.top + Math.max(label.y1, disc?.y1 ?? label.y1),
      };
    };
    return () => { boundsRef.current = undefined; };
  }, [boundsRef, getThree, scratch]);

  const left = -width / 2 + PADDING;
  return (
    <group ref={groupRef}>
      <Billboard>
        <mesh geometry={borderGeometry} material={materials.border} renderOrder={RENDER_ORDER} raycast={() => null} />
        <mesh geometry={backgroundGeometry} material={materials.fill} renderOrder={RENDER_ORDER + 1} raycast={() => null} />
        <mesh geometry={dotGeometry} material={materials.dot} position={[left + DOT, 0, 0]} renderOrder={RENDER_ORDER + 2} raycast={() => null} />
        <Suspense fallback={null}>
          <Text
            renderOrder={RENDER_ORDER + 2}
            font={LABEL_FONT_URL}
            position={[left + DOT * 2 + DOT_GAP, 0, 0]}
            anchorX="left"
            anchorY="middle"
            fontSize={FONT_SIZE}
            material={materials.name}
            raycast={() => null}
            onSync={onNameSync}
          >
            {labelText(shown)}
          </Text>
          {count && (
            <Text
              renderOrder={RENDER_ORDER + 2}
              font={LABEL_FONT_URL}
              position={[width / 2 - PADDING, 0, 0]}
              anchorX="right"
              anchorY="middle"
              fontSize={FONT_SIZE}
              material={materials.count}
              raycast={() => null}
              onSync={onCountSync}
            >
              {labelText(count)}
            </Text>
          )}
        </Suspense>
        <mesh ref={hitRef} geometry={hitGeometry} scale={[width + HIT_MARGIN * 2, HEIGHT + HIT_MARGIN * 2, 1]} {...handlers}>
          <meshBasicMaterial visible={false} />
        </mesh>
      </Billboard>
    </group>
  );
});

SemanticSinkLabel.displayName = "SemanticSinkLabel";
