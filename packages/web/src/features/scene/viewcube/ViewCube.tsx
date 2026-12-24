import { Edges, Hud, OrthographicCamera } from "@react-three/drei";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useMemo, useRef, useState } from "react";
import type { Group} from "three";
import { Euler, Quaternion, Vector3 } from "three";

import { viewCubeColors } from "./viewCubeColors";
import { dragDeltaToFrameNormal, faceToFrame, frameQuaternionToCubeQuaternion } from "./viewCubeFrameMath";
import {
  BOX_MATERIAL_FACE_ORDER,
  cameraQuaternionToCubeQuaternion,
  dragDeltaToRotate,
  faceToOrientation,
  type CubeFace,
} from "./viewCubeMath";

import { projectionFrameFromView } from "@/features/scene/camera/cameraProjectionFrame";
import { useSceneTheme } from "@/features/scene/canvas/useSceneTheme";
import { planeNormalFromQuaternion } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import { useViewCubeSlotStore } from "@/features/shell/viewcube/viewCubeSlotStore";
import { getHost } from "@/shared/host/currentHost";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

/**
 * Viewcube shell (faces only). Stateless: mirrors the live camera quaternion
 * (or, in 2D mode, the projection frame via `viewCubeFrameMath.ts`) every
 * frame, while click/drag handlers write straight to `cameraControls` so
 * mirror and drive can't desync. Hand-rolled rather than drei's
 * `GizmoHelper`/`GizmoViewcube`, which bypass camera-controls' own easing and
 * have no drag-to-orbit.
 */

// drei's OrthographicCamera inside <Hud> uses a size-matched frustum, so a
// child at (x, y, 0) sits at that literal pixel offset from screen center.
// Fallback corner margin, used only until the scene chrome's view cube slot
// (under the toolbar, `features/shell/viewcube/ViewCubeSlot.tsx`) reports where to draw.
const HUD_MARGIN_PX = 90;
const CUBE_SCALE_PX = 46;

// Above EffectComposer's useFrame priority (PostProcessing.tsx) so the cube
// composites on top of the already bloom-processed frame.
const HUD_RENDER_PRIORITY = 2;

// In Obsidian the cube is drawn turned a little, so a view straight from the front still shows its top and one
// side and reads as a cube, not as a grey square (ticket 322). Which face a click hits is unchanged.
const HOST_TILT = new Quaternion().setFromEuler(new Euler(0.4, -0.5, 0));

const DRAG_SENSITIVITY = 0.006;
const DRAG_CLICK_THRESHOLD_PX = 4;

// Flat per-face colors (no lights in the HUD scene, meshBasicMaterial only),
// hover, silhouette and the back-to-3D ring: all from the active scene theme
// (`viewCubeColors.ts`), so the cube follows light and dark (#131).

// Small ring below the cube, only rendered in 2D. A different shape/color
// than any face so it can't be mistaken for a re-orientation target.
const BACK_TO_3D_RADIUS_PX = 10;
const BACK_TO_3D_INNER_RADIUS_PX = 6;
const BACK_TO_3D_OFFSET_Y = -(CUBE_SCALE_PX + 22);

function BackTo3DButton({ onClick }: { onClick: () => void }) {
  const [hovered, setHovered] = useState(false);
  const colors = viewCubeColors(useSceneTheme());

  return (
    <mesh
      position={[0, BACK_TO_3D_OFFSET_Y, 0]}
      onPointerOver={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHovered(false);
      }}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <ringGeometry args={[BACK_TO_3D_INNER_RADIUS_PX, BACK_TO_3D_RADIUS_PX, 24]} />
      <meshBasicMaterial
        color={hovered ? colors.hover : colors.backTo3D}
        toneMapped={false}
      />
    </mesh>
  );
}

interface DragState {
  pointerId: number;
  lastClientX: number;
  lastClientY: number;
  totalMovementPx: number;
  faceAtDown: CubeFace | null;
}

function CubeFaces({
  onFaceClick,
  onDragRotate,
}: {
  onFaceClick: (face: CubeFace) => void;
  onDragRotate: (dx: number, dy: number) => void;
}) {
  const [hoveredMaterialIndex, setHoveredMaterialIndex] = useState<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const colors = viewCubeColors(useSceneTheme());

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const faceIndex = e.faceIndex ?? null;
    const materialIndex = faceIndex != null ? Math.floor(faceIndex / 2) : null;
    dragRef.current = {
      pointerId: e.pointerId,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
      totalMovementPx: 0,
      faceAtDown: materialIndex != null ? BOX_MATERIAL_FACE_ORDER[materialIndex] : null,
    };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (e.faceIndex != null) {
      setHoveredMaterialIndex(Math.floor(e.faceIndex / 2));
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.lastClientX;
    const dy = e.clientY - drag.lastClientY;
    drag.lastClientX = e.clientX;
    drag.lastClientY = e.clientY;
    drag.totalMovementPx += Math.abs(dx) + Math.abs(dy);

    if (drag.totalMovementPx > DRAG_CLICK_THRESHOLD_PX && (dx !== 0 || dy !== 0)) {
      onDragRotate(dx, dy);
    }
  };

  const handlePointerUp = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.pointerId !== e.pointerId) return;
    (e.target as Element).releasePointerCapture?.(e.pointerId);

    // Below the drag threshold with a known pressed face = a face-snap click; using the
    // captured pointerdown face avoids a spurious snap if the drag ends outside the cube.
    if (drag.totalMovementPx <= DRAG_CLICK_THRESHOLD_PX && drag.faceAtDown) {
      onFaceClick(drag.faceAtDown);
    }
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHoveredMaterialIndex(null);
  };

  return (
    <mesh
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerOut={handlePointerOut}
    >
      <boxGeometry args={[1, 1, 1]} />
      {BOX_MATERIAL_FACE_ORDER.map((face, index) => (
        <meshBasicMaterial
          key={face}
          attach={`material-${index}`}
          color={hoveredMaterialIndex === index ? colors.hover : colors.faces[face]}
          toneMapped={false}
        />
      ))}
      <Edges color={colors.edge} />
    </mesh>
  );
}

export function ViewCube() {
  const size = useThree((s) => s.size);
  const cubeGroupRef = useRef<Group>(null);

  // Subscribes only to the 2D/3D bit, not the frame object itself (which gets
  // a fresh identity every drag tick); the mirror/drive paths below read the
  // live frame via `getState()` instead.
  const isTwoD = useSimulationConfigStore((s) => s.projectionFrame !== null);

  // Allocated once; the mirror path (useFrame, below) reuses these every frame.
  const scratchCameraQuaternion = useMemo(() => new Quaternion(), []);
  const scratchFrameQuaternion = useMemo(() => new Quaternion(), []);
  const scratchCubeQuaternion = useMemo(() => new Quaternion(), []);

  useFrame(() => {
    const group = cubeGroupRef.current;
    if (!group) return;

    const frame = useSimulationConfigStore.getState().projectionFrame;
    if (frame) {
      // 2D: cube orientation follows the (rotation-locked) projection frame, not the camera.
      scratchFrameQuaternion.set(
        frame.quaternion[0],
        frame.quaternion[1],
        frame.quaternion[2],
        frame.quaternion[3]
      );
      frameQuaternionToCubeQuaternion(scratchFrameQuaternion, scratchCubeQuaternion);
    } else {
      // 3D: cube orientation follows the main camera quaternion.
      const controls = useCameraControlsStore.getState().cameraControls;
      if (!controls) return;
      scratchCameraQuaternion.copy(controls.camera.quaternion);
      cameraQuaternionToCubeQuaternion(scratchCameraQuaternion, scratchCubeQuaternion);
    }
    group.quaternion.copy(scratchCubeQuaternion);
    if (getHost().preferredLayout === "thin") group.quaternion.premultiply(HOST_TILT);
  });

  const handleFaceClick = (face: CubeFace) => {
    const controls = useCameraControlsStore.getState().cameraControls;
    if (!controls) return;

    const projectionFrame = useSimulationConfigStore.getState().projectionFrame;
    if (projectionFrame) {
      // 2D: re-capture the frame at the clicked face's normal instead of moving the
      // (rotation-locked) camera; the graph/sinks re-flatten downstream from that change.
      const target = controls.getTarget(new Vector3(), true);
      useSimulationConfigStore.getState().setProjectionFrame(faceToFrame(face, target));
      return;
    }

    // 3D: click-to-snap the camera.
    const { azimuth, polar } = faceToOrientation(face);
    // Eased via the shared `controls.smoothTime`, not a bespoke tween.
    void controls.rotateTo(azimuth, polar, true);
  };

  const handleDragRotate = (dx: number, dy: number) => {
    const controls = useCameraControlsStore.getState().cameraControls;
    if (!controls) return;

    const projectionFrame = useSimulationConfigStore.getState().projectionFrame;
    if (projectionFrame) {
      // 2D: re-capture the frame continuously as the user drags, without orbiting the camera.
      const currentNormal = planeNormalFromQuaternion(projectionFrame.quaternion);
      const nextNormal = dragDeltaToFrameNormal(currentNormal, dx, dy, DRAG_SENSITIVITY);
      const target = controls.getTarget(new Vector3(), true);
      useSimulationConfigStore
        .getState()
        .setProjectionFrame(projectionFrameFromView(nextNormal, target));
      return;
    }

    // 3D: free-orbit the camera, transition-smoothed like camera-controls' own drag-rotate.
    const { dAzimuth, dPolar } = dragDeltaToRotate(dx, dy, DRAG_SENSITIVITY);
    void controls.rotate(dAzimuth, dPolar, true);
  };

  const handleBackTo3D = () => {
    // Depth restore and rotation unlock happen downstream, triggered by the frame going null.
    useSimulationConfigStore.getState().setProjectionFrame(null);
  };

  // Top-right, matching CAD viewcube convention: centred on the slot the
  // scene chrome reserves under the toolbar, so no DOM chrome covers it (#83).
  const anchor = useViewCubeSlotStore((s) => s.anchor);
  const hudX = anchor ? anchor.x - size.width / 2 : size.width / 2 - HUD_MARGIN_PX;
  const hudY = anchor ? size.height / 2 - anchor.y : size.height / 2 - HUD_MARGIN_PX;

  // The flat camera (2D) cannot turn, so there is nothing for the cube to show or drive:
  // it is hidden until the camera can turn (its slot is not reserved either).
  if (isTwoD) return null;

  return (
    <Hud renderPriority={HUD_RENDER_PRIORITY}>
      <OrthographicCamera makeDefault position={[0, 0, 200]} />
      <group position={[hudX, hudY, 0]}>
        <group ref={cubeGroupRef} scale={[CUBE_SCALE_PX, CUBE_SCALE_PX, CUBE_SCALE_PX]}>
          <CubeFaces onFaceClick={handleFaceClick} onDragRotate={handleDragRotate} />
        </group>
        {isTwoD && <BackTo3DButton onClick={handleBackTo3D} />}
      </group>
    </Hud>
  );
}
