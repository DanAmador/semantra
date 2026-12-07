import { Plane, Vector3, type Camera, type Raycaster } from "three";

import type { ScreenPoint } from "@/features/interaction/types";
import {
  setRayFromClient,
  setRayFromOffset,
} from "@/shared/lib/coords";

export interface PlaneDragSession {
  plane: Plane;
  anchor: Vector3;
  offset: Vector3;
  lastHit: Vector3 | null;
}

interface SetupPlaneDragOptions {
  camera: Camera;
  raycaster: Raycaster;
  element: HTMLElement;
  screen: ScreenPoint;
  anchor: Vector3;
}

interface UpdatePlaneDragOptions {
  session: PlaneDragSession;
  camera: Camera;
  raycaster: Raycaster;
  element: HTMLElement;
  screen: ScreenPoint;
  out?: Vector3;
}

const setRayFromScreen = (
  screen: ScreenPoint,
  camera: Camera,
  raycaster: Raycaster,
  element: HTMLElement
) => {
  if (screen.kind === "offset") {
    setRayFromOffset(screen.x, screen.y, camera, raycaster, element);
    return;
  }
  setRayFromClient(screen.x, screen.y, camera, raycaster, element);
};

export const setupPlaneDrag = ({
  camera,
  raycaster,
  element,
  screen,
  anchor,
}: SetupPlaneDragOptions): PlaneDragSession => {
  const normal = new Vector3();
  camera.getWorldDirection(normal);

  const plane = new Plane().setFromNormalAndCoplanarPoint(normal, anchor);

  setRayFromScreen(screen, camera, raycaster, element);

  const hitPoint = new Vector3();
  const hit = raycaster.ray.intersectPlane(plane, hitPoint);

  const anchorPoint = new Vector3();
  const offset = new Vector3();

  if (hit) {
    anchorPoint.copy(hitPoint);
    offset.copy(hitPoint).sub(anchor);
  } else {
    anchorPoint.copy(anchor);
    offset.set(0, 0, 0);
  }

  return {
    plane,
    anchor: anchorPoint,
    offset,
    lastHit: hit ? hitPoint.clone() : null,
  };
};

export const updatePlaneDrag = ({
  session,
  camera,
  raycaster,
  element,
  screen,
  out = new Vector3(),
}: UpdatePlaneDragOptions) => {
  setRayFromScreen(screen, camera, raycaster, element);
  const hit = raycaster.ray.intersectPlane(session.plane, out);
  if (!hit) {
    return null;
  }
  session.lastHit = out.clone();
  return out;
};
