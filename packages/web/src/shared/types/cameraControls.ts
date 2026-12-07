import type { CameraControls as DreiCameraControls } from "@react-three/drei";
import type React from "react";
import { OrthographicCamera, PerspectiveCamera } from "three";

export type CameraControlsRef = React.ElementRef<typeof DreiCameraControls>;

export type CameraControlsImpl = CameraControlsRef & {
  isOrthographicCamera: () => boolean;
  isPerspectiveCamera: () => boolean;
};

export const enhanceCameraControls = (
  controls: CameraControlsRef | null
): CameraControlsImpl | null => {
  if (!controls) return null;

  const impl = controls as CameraControlsImpl;
  if (!impl.isOrthographicCamera) {
    impl.isOrthographicCamera = () => impl.camera instanceof OrthographicCamera;
  }
  if (!impl.isPerspectiveCamera) {
    impl.isPerspectiveCamera = () => impl.camera instanceof PerspectiveCamera;
  }
  return impl;
};
