import { Vector3, type Camera, type Raycaster } from "three";

import type { ScreenPoint } from "@/features/interaction/types";
import { setupPlaneDrag, updatePlaneDrag, type PlaneDragSession } from "@/features/interaction/utils";

interface PlaneDragEnvironment {
  camera: Camera;
  raycaster: Raycaster;
  element: HTMLElement;
}

interface StartPlaneDragSessionInput extends PlaneDragEnvironment {
  screen: ScreenPoint;
  anchor: Vector3;
  cameraLock: { acquire: () => void };
}

interface SamplePlaneDragHitInput extends PlaneDragEnvironment {
  session: PlaneDragSession;
  screen: ScreenPoint;
  out: Vector3;
}

interface EndPlaneDragSessionInput {
  cameraLock: { release: () => void };
  clearSession: () => void;
}

export const startPlaneDragSession = ({
  camera,
  raycaster,
  element,
  screen,
  anchor,
  cameraLock,
}: StartPlaneDragSessionInput) => {
  const session = setupPlaneDrag({
    camera,
    raycaster,
    element,
    screen,
    anchor,
  });

  cameraLock.acquire();

  return {
    session,
    dragAnchorStart: session.anchor.clone(),
  };
};

export const samplePlaneDragHit = ({
  session,
  camera,
  raycaster,
  element,
  screen,
  out,
}: SamplePlaneDragHitInput) =>
  updatePlaneDrag({
    session,
    camera,
    raycaster,
    element,
    screen,
    out,
  });

export const endPlaneDragSession = ({
  cameraLock,
  clearSession,
}: EndPlaneDragSessionInput) => {
  clearSession();
  cameraLock.release();
};
