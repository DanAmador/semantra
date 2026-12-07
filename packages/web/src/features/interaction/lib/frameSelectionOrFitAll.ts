import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getActiveSelectedIds } from "@/features/interaction/state/selectedIds";
import { fitCameraToGraph } from "@/features/scene/camera/fitCameraToGraph";

/**
 * Fits the whole graph immediately, through the same helper the Fit button
 * (`ViewportControls`/`NavigationBar`, `fitCameraToGraph.ts`) already calls —
 * never a camera file edit of our own (lane C owns `features/scene/camera/**`).
 * `force: true` is what makes it act at once instead of waiting for the user's
 * camera gesture to end or deferring to auto-fit rules.
 */
export const fitAllNow = (): void => {
  fitCameraToGraph(undefined, { force: true });
};

/**
 * The `F` shortcut (#59), and the toolbar's Fit button and the inspector's
 * Focus button (#83, #86): frame the current selection, or fit the whole graph
 * when nothing is selected. Reuses the exact seam double-click fly-to and
 * query-result/timeline-block framing already use — dispatching a
 * `CameraFocusIntent` with a `"nodes"` target through the interaction hub
 * (`CameraFocusHandler.focusNodes`, task 09) — rather than a new camera path.
 * Takes the triggering key press or click, as the hub's `dispatch` does.
 *
 * Reads `getActiveSelectedIds` (K1 fix round 2), not the raw selection: a
 * hidden, out-of-Block or awaiting-a-fetch node stays selected on purpose
 * (`useSelectionIntegrity.ts`) but has nothing on screen to frame, so it must
 * never count here — only what is actually active in the graph right now.
 */
export const frameSelectionOrFitAll = (event: KeyboardEvent | MouseEvent | PointerEvent): void => {
  const ids = Array.from(getActiveSelectedIds());
  if (ids.length === 0) {
    fitAllNow();
    return;
  }
  useInteractionHubStore.getState().dispatch(event, {
    type: "cameraFocus",
    mode: "manual",
    target: { type: "nodes", ids },
  });
};
