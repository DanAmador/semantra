import { createPortal, useFrame, useThree } from "@react-three/fiber";
import { useMemo } from "react";
import { Scene } from "three";

import { EdgeLabelInjector } from "./EdgeLabelInjector";
import { LabelInjector } from "./LabelInjector";
import { NodeStatusOverlay } from "./NodeStatusOverlay";

/**
 * Draws the labels and status markers in their own scene, after the graph, with the root's
 * camera. That camera also goes to the portal (#179): a portal otherwise keeps the camera it was
 * created with, so after the perspective and orthographic lenses swap, everything inside it
 * (label sizing, Billboards, pointer hits on labels) would read a camera the overlay no longer
 * draws with, and labels would change size as they neared or left the camera.
 */
export const LabelOverlay = () => {
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera);
  const scene = useMemo(() => new Scene(), []);
  const portalState = useMemo(() => ({ camera }), [camera]);

  useFrame(() => {
    const previousAutoClear = gl.autoClear;
    gl.autoClear = false;
    gl.clearDepth();
    gl.render(scene, camera);
    gl.autoClear = previousAutoClear;
  }, 10);

  return createPortal(
    <>
      <LabelInjector />
      <EdgeLabelInjector />
      <NodeStatusOverlay />
    </>,
    scene,
    portalState
  );
};
