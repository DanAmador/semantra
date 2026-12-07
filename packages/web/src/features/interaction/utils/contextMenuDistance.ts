import { Vector3, type Camera } from "three";

import { MENU_DISTANCE } from "@/features/interaction/constants";
import type { OrbitTarget } from "@/shared/store/cameraControlsStore";
import type { CameraControlsImpl } from "@/shared/types/cameraControls";

const scratchCameraPos = new Vector3();
const scratchCameraTarget = new Vector3();

const isValidDistance = (distance: number) =>
  Number.isFinite(distance) && distance > 0.0001;

const getDistanceFromControls = (
  cameraControlsRef: React.RefObject<CameraControlsImpl> | null,
  cameraControls: CameraControlsImpl | null
) => {
  // Try direct instance first, then fall back to ref
  const controls = cameraControls ?? cameraControlsRef?.current ?? null;
  if (!controls) return null;

  controls.getPosition(scratchCameraPos, true);
  controls.getTarget(scratchCameraTarget, true);
  const distance = scratchCameraPos.distanceTo(scratchCameraTarget);
  return isValidDistance(distance) ? distance : null;
};

const getDistanceFromOrbitTarget = (
  camera: Camera,
  orbitTarget: OrbitTarget | null
) => {
  if (!orbitTarget) return null;

  const targetX = Number(orbitTarget.position.x);
  const targetY = Number(orbitTarget.position.y);
  const targetZ = Number(orbitTarget.position.z);
  if (!Number.isFinite(targetX) || !Number.isFinite(targetY) || !Number.isFinite(targetZ)) {
    return null;
  }

  const dx = camera.position.x - targetX;
  const dy = camera.position.y - targetY;
  const dz = camera.position.z - targetZ;
  const distance = Math.hypot(dx, dy, dz);
  return isValidDistance(distance) ? distance : null;
};

export const getContextMenuDistance = (
  camera: Camera,
  cameraControlsRef: React.RefObject<CameraControlsImpl> | null,
  orbitTarget: OrbitTarget | null,
  cameraControls?: CameraControlsImpl | null
) => {
  const controlDistance = getDistanceFromControls(cameraControlsRef, cameraControls ?? null);
  if (controlDistance !== null) {
    return controlDistance;
  }

  const orbitDistance = getDistanceFromOrbitTarget(camera, orbitTarget);
  if (orbitDistance !== null) {
    return orbitDistance;
  }

  const cameraDistance = camera.position.length();
  if (isValidDistance(cameraDistance)) {
    return cameraDistance;
  }

  return MENU_DISTANCE;
};
