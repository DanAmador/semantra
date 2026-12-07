import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";
import { createCameraLockToken } from "@/features/interaction/utils/cameraLockToken";

/**
 * The three-branch touch long-press grammar: (a) release-in-place → `explore` intent
 * (up handler + `ExploreHandler`), (b) drag-off → `beginNodePathGesture`, (c) canvas
 * → `armCanvasSelectionTool`. Pure store reads/writes, no gesture/DOM plumbing, so
 * each branch stays unit-testable.
 */

/** Branch (c): long-press on empty canvas arms the marquee selection tool. */
export const armCanvasSelectionTool = () => {
  const store = useSelectionToolStore.getState();
  store.setTool("select");
  store.setMarquee(true);
};

/**
 * Branch (b): a node long-press that drags off hands the gesture to the existing
 * interactive path gizmo, translating the touch gesture into intents
 * `PathGestureHandler` already understands. Release resolves via a window-level
 * `pointerup` (fires once regardless of which R3F object the finger lifts over);
 * `pointerId` scoping stops a different finger from resolving/cancelling the
 * gesture on multi-touch devices.
 */
export const beginNodePathGesture = (startNodeId: string, pointerId: number) => {
  useInteractivePathStore.getState().activate(startNodeId);
  // The finger draws the path now, so the camera holds still under it (a press alone
  // never locks it on touch, see `useInteractionLifecycle`).
  const cameraLock = createCameraLockToken("node-path-gesture");
  cameraLock.acquire();

  const cleanup = () => {
    cameraLock.release();
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
  };
  const onPointerUp = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    cleanup();
    resolvePathGestureRelease();
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    cleanup();
    if (useInteractivePathStore.getState().isActive) {
      useInteractivePathStore.getState().deactivate();
    }
  };

  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerCancel);
};

/** How far, in CSS px, a finger moves off a node it long-pressed before a path starts from it. */
export const PATH_DRAG_OFF_PX = 10;

/**
 * A finger that has long-pressed a node holds it: the camera stops turning under it, and
 * moving `PATH_DRAG_OFF_PX` off draws a path from it (branch (b)); lifting in place leaves the
 * explore to the up handler (branch (a)). Watched on the window: R3F hands a mesh no moves for
 * a finger (use-gesture follows touch events, and the node adapter tracks no move), so neither
 * drag path ever saw this one. `onDragOff` lets the pointer's memo know, so its release does
 * not explore as well. Returns the watch's cleanup.
 */
export const holdLongPressedNode = (
  nodeId: string,
  pointerId: number,
  from: { x: number; y: number },
  onDragOff: () => void,
): (() => void) => {
  const cameraLock = createCameraLockToken("long-pressed-node");
  cameraLock.acquire();

  const cleanup = () => {
    cameraLock.release();
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerEnd);
    window.removeEventListener("pointercancel", onPointerEnd);
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    if (Math.hypot(event.clientX - from.x, event.clientY - from.y) < PATH_DRAG_OFF_PX) return;
    cleanup();
    onDragOff();
    beginNodePathGesture(nodeId, pointerId);
  };
  const onPointerEnd = (event: PointerEvent) => {
    if (event.pointerId !== pointerId) return;
    cleanup();
  };

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerEnd);
  window.addEventListener("pointercancel", onPointerEnd);
  return cleanup;
};

/**
 * Resolve the release of a live touch path gesture and feed `PathGestureHandler` the
 * matching intent. "Target under the finger" is the currently hovered node, the same
 * snap the rubber-band overlay displays. Idempotent: no-ops once already resolved.
 */
export const resolvePathGestureRelease = () => {
  const { isActive, startNodeId } = useInteractivePathStore.getState();
  if (!isActive || !startNodeId) return;

  const { dispatchIntent } = useInteractionHubStore.getState();
  const hovered = useHoverStore.getState().hoveredNodeIds;
  const releaseNodeId = hovered.values().next().value as string | undefined;

  if (releaseNodeId) {
    // Commit path start→target, or cancel if it is the start node; the handler
    // decides which. wasDrag:false so PathGestureHandler.canHandle accepts it.
    dispatchIntent({
      type: "selectEnd",
      target: { type: "node", id: releaseNodeId },
      wasDrag: false,
      mode: "add",
    });
  } else {
    // Background release → pointer-sourced clear → prefilled path palette.
    dispatchIntent({
      type: "clear",
      target: { type: "canvas", id: null },
      source: "pointer",
    });
  }
};
