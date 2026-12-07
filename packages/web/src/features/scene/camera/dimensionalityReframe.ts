import { fitCameraToGraph } from "@/features/scene/camera/fitCameraToGraph";
import { claimFrameRequest } from "@/features/scene/camera/resultFraming";
import { PLANE_CONSTRAINT_SETTLE_MS } from "@/features/scene/graph/simulation/forces/planeConstraintForce";
import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { prefersReducedMotion } from "@/shared/lib/motion";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

/** Stops the pending flatten reframe, or null when none is pending. */
let cancelPending: (() => void) | null = null;

/** Drops a flatten reframe that has not landed yet. */
export const cancelFlattenReframe = (): void => {
  cancelPending?.();
  cancelPending = null;
};

/**
 * Frames the flattened graph once it has settled onto the plane (#108, audit
 * M3: "after the 2D toggle the view looks unchanged until Fit"). Entering 2D
 * never turns the camera: the plane is the one the user already faces
 * (`CameraDimensionalityTransition`), and nodes glide onto it for
 * `PLANE_CONSTRAINT_SETTLE_MS`. Then this frames the result through the same
 * path as a physics mode switch (#106, `presetActions.ts`'s
 * `requestPresetReframe`): the shared frame request (`claimFrameRequest`),
 * held until the glide ends and then waiting out the rest of the settle,
 * ending in the exact call Fit makes (`fitCameraToGraph`), which slides and
 * dollies in one move into the part of the canvas the chrome leaves free.
 *
 * The user's gesture wins. The request is made at the toggle, so any camera
 * gesture after it (an orbit, pan or zoom during the glide) drops it for
 * good, as does an explicit Fit, a newer result or mode-switch frame, or
 * leaving 2D again. Reduced motion jumps instead of easing.
 */
export const requestFlattenReframe = (): void => {
  cancelFlattenReframe();
  const ids = [...useSimulationStore.getState().nodeLookup.keys()];
  if (ids.length === 0) return;
  cancelPending = claimFrameRequest(
    ids,
    () => {
      cancelPending = null;
      fitCameraToGraph(undefined, { force: true, enableTransition: !prefersReducedMotion() });
    },
    { minDelayMs: PLANE_CONSTRAINT_SETTLE_MS },
  );
};

/**
 * The 2D/3D toggle (the toolbar's and the View menu's): switches, and on
 * entering 2D frames the flattened graph once it settles. Leaving 2D keeps
 * the camera where it is. Other writers of the dimensionality (a timeline
 * block's view, a restored workspace) call the store directly and bring
 * their own framing.
 */
export const switchDimensionality = (next: 2 | 3): void => {
  const config = useSimulationConfigStore.getState();
  if (config.dimensionality === next) return;
  config.setDimensionality(next);
  if (next === 2) requestFlattenReframe();
  else cancelFlattenReframe();
};
