import { OrthographicCamera, PerspectiveCamera, Vector3, type Vector3Like } from "three";

import type { SceneObstructions, SceneRect } from "@/features/shell/obstructions/sceneObstructions";
import type { CameraDirectorApi } from "@/shared/types/camera";

/**
 * Opening the Inspector must not cover the node it inspects (audit F8). The
 * right dock's card lies over the canvas; a node right of centre ends up
 * behind it. When the Inspector opens, or the node it inspects changes, the
 * view slides sideways (a focal-offset shift: no truck, no rotation, no zoom,
 * the orbit target stays on the graph) by the overlap, so the node
 * sits just left of the dock. Once per open or node change, never per frame.
 */

/** CSS px kept between the node and the dock's left edge (a node's marker and its label start). */
export const INSPECTOR_CLEARANCE_MARGIN_PX = 48;

/**
 * The dock only counts as a column beside the graph when this much of the
 * canvas stays left of it. A phone's dock takes the whole row; trucking the
 * graph out of that would push it off the other side.
 */
const MIN_ROOM_FRACTION = 0.3;

/**
 * How far left, in CSS px, a node at `node` (canvas px) has to move to sit
 * `margin` px before `dock`'s left edge; 0 when the dock does not cover it
 * (it is left of the dock and its margin, or above or below the dock's rows,
 * or there is no dock). Pure.
 */
export const inspectorClearance = (node: { x: number; y: number }, dock: SceneRect | null, margin: number): number => {
  if (!dock || dock.width <= 0 || dock.height <= 0) return 0;
  if (node.y < dock.y || node.y > dock.y + dock.height) return 0;
  const wanted = dock.x - margin;
  return node.x > wanted ? node.x - wanted : 0;
};

const ndc = new Vector3();

/** World units one CSS px spans at `world`'s depth, or null when the node is not in front of the camera. */
const worldPerPixelAt = (camera: PerspectiveCamera | OrthographicCamera, world: Vector3, canvasHeight: number) => {
  if (camera instanceof PerspectiveCamera) {
    const depth = -world.clone().applyMatrix4(camera.matrixWorldInverse).z;
    if (!(depth > 0)) return null;
    return (2 * depth * Math.tan((camera.getEffectiveFOV() * Math.PI) / 360)) / canvasHeight;
  }
  return (camera.top - camera.bottom) / camera.zoom / canvasHeight;
};

export interface ClearInspectedNodeDeps {
  nodeId: string;
  director: CameraDirectorApi | null;
  /** The node's live world position (`liveNodePositionRef.current`), null when it has none. */
  positionOf: (nodeId: string) => Vector3Like | null;
  /** The chrome as measured (`useSceneObstructionsStore`). */
  obstructions: SceneObstructions | null;
  /** The person is dragging or wheel-zooming the camera: they win. */
  isGestureActive: () => boolean;
  /** False while something holds a camera lock (a node drag, a dialog). */
  controlsEnabled: () => boolean;
  margin?: number;
  /** False under reduced motion: the view jumps. */
  enableTransition?: boolean;
}

/**
 * Shifts the view so the inspected node clears the right dock. Returns the
 * shift it asked for in CSS px (0 when it did nothing).
 */
export const clearInspectedNode = ({
  nodeId,
  director,
  positionOf,
  obstructions,
  isGestureActive,
  controlsEnabled,
  margin = INSPECTOR_CLEARANCE_MARGIN_PX,
  enableTransition = true,
}: ClearInspectedNodeDeps): number => {
  if (!director || !obstructions || !obstructions.rightDock) return 0;
  const { width, height, rightDock } = obstructions;
  if (!(width > 0) || !(height > 0)) return 0;
  if (rightDock.x < MIN_ROOM_FRACTION * width) return 0;
  // User gestures always win; so does anything that locked the camera.
  if (isGestureActive() || !controlsEnabled()) return 0;
  // A fly-to or a focus chain is under way: the pose read now is not where it lands.
  if (director.isMoving()) return 0;

  const camera = director.getControls()?.camera;
  const position = positionOf(nodeId);
  if (!camera || !position) return 0;

  camera.updateMatrixWorld();
  const world = new Vector3(position.x, position.y, position.z);
  ndc.copy(world).project(camera);
  if (!Number.isFinite(ndc.x) || !Number.isFinite(ndc.y) || ndc.z > 1) return 0;
  const screen = { x: ((ndc.x + 1) / 2) * width, y: ((1 - ndc.y) / 2) * height };

  const shift = inspectorClearance(screen, rightDock, margin);
  if (shift <= 0) return 0;
  const perPixel = worldPerPixelAt(camera, world, height);
  if (perPixel === null || !(perPixel > 0) || !Number.isFinite(perPixel)) return 0;

  // The focal offset shifts the camera along its right axis (the orbit target
  // stays on the graph), which slides the scene left on screen.
  void director.shiftFocalOffset(shift * perPixel, enableTransition);
  return shift;
};
