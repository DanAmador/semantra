// Shared stores (cross-feature, no single owner). projectionFocusStore.ts is intentionally
// NOT re-exported here; its consumers import it deep (`@/shared/store/projectionFocusStore`).

export { useCameraControlsStore } from './cameraControlsStore';
export type { OrbitTarget, CameraMode, FollowTarget } from './cameraControlsStore';

export { useCameraDirectorStore } from './cameraDirectorStore';

export { useSessionQueryActivityStore } from './sessionQueryActivityStore';

export { useLabelStore } from './labelStore';
export type { LabelDiffEntry, LabelEntry } from './labelStore';

export {
  WORLD_XY_FRAME,
  useSimulationConfigStore,
  useSimulationDimensionality,
  useSimulationCameraProjection,
  usePerspectiveFov,
} from './simulationConfigStore';
export type {
  HeightBy,
  SimulationConfigSink,
  SimulationConfigSinkPatch,
  SimulationConfigState,
} from './simulationConfigStore';

export { useViewportControlsStore } from './viewportControlsStore';
export type {
  HoverHighlightDirection,
  ViewportControlsSettings,
  ViewportControlsState,
} from './viewportControlsStore';
