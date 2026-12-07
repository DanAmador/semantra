import { OrthographicCamera, PerspectiveCamera, type Camera } from "three";

// World-units-per-screen-pixel math shared by DraggableLabel, LabelInjector, and
// NodeStatusOverlay. Deliberately does not clamp a zero/negative viewportHeightPx; a
// degenerate height propagates whatever IEEE-754 division produces, uncaught.
const DEFAULT_FOV_DEG = 50;

/** Zero-allocation; call every frame without creating garbage. */
export const worldUnitsPerScreenPixel = (
  camera: Camera,
  distance: number,
  viewportHeightPx: number,
): number => {
  if (camera instanceof OrthographicCamera) {
    return (camera.top - camera.bottom) / camera.zoom / viewportHeightPx;
  }
  const fovDeg = camera instanceof PerspectiveCamera ? camera.fov : DEFAULT_FOV_DEG;
  const fovYRad = (fovDeg * Math.PI) / 180;
  return (2 * distance * Math.tan(fovYRad / 2)) / viewportHeightPx;
};
