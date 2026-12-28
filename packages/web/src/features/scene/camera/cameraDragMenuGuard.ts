import { subscribePointerLifecycle } from "@/features/interaction/utils";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

interface DragEmitter {
  addEventListener: (type: "controlstart" | "control" | "controlend", listener: () => void) => void;
  removeEventListener: (type: "controlstart" | "control" | "controlend", listener: () => void) => void;
}

/** How the guard listens for window blur / tab visibilitychange. Injectable for tests
 *  (see `NodeDragHandler.ts`'s identical `SubscribeLifecycle` seam). */
type SubscribeLifecycle = typeof subscribePointerLifecycle;

/**
 * Bounded backstop for the armed signal: if neither `controlend` nor a
 * lifecycle event ever arrives (belt AND suspenders — see below), the
 * suppression heals on its own instead of staying stuck for the rest of the
 * session. A few seconds is far longer than any real drag's `control` gap
 * (renewed on every move) but short enough that a genuinely abandoned drag
 * recovers quickly.
 */
export const DRAG_MENU_SUPPRESS_EXPIRY_MS = 3000;

/**
 * A right-button pan that ends over a node must not open that node's menu
 * (it did, live: every pan that ended on a node popped "Collapse branch /
 * Explore / Pin node"). While a bracketed camera drag is moving the camera,
 * this keeps a dedicated signal armed (`setSuppressed(true)`, see
 * `interactionHubStore.ts`'s `cameraDragSuppressingContextMenu`) that both the
 * canvas AND node pointer adapters check unconditionally. It must be armed
 * before the pointer comes up: camera-controls reports `controlend` from a
 * document-level listener, after the canvas (or node) has already handled the
 * pointer-up that would open the menu, so disarming on a normal drag happens
 * on `controlend`, not on a timer. Wheel zooms have no bracket and are
 * ignored. Returns a detach function.
 *
 * This signal is deliberately separate from the pre-existing, time-boxed,
 * canvas-only `contextMenuSuppressUntil` (armed by a node's own right
 * mousedown): reusing that single flag for both jobs let a node's own
 * zero-movement right-click suppress its own menu (see the C1 regression this
 * guard's split was written to fix).
 *
 * `controlend` alone isn't reliable: `camera-controls` dispatches it only
 * from its own `pointerup`/`pointercancel` handlers, with no
 * blur/visibilitychange listener anywhere in the library. A right-button drag
 * interrupted by a tab switch, an OS notification, or backgrounding the
 * window releases the mouse button outside the browser, so neither
 * `pointerup` nor `pointercancel` is ever delivered, `controlend` never
 * fires, and the flag would stay armed forever, silently killing every
 * context menu for the rest of the session. `NodeDragHandler.ts` already
 * fixes the identical class of bug for node drags by subscribing to the
 * shared `subscribePointerLifecycle` bus and force-ending the drag on
 * `blur`/`visibilitychange`; this guard does the same, force-disarming
 * instead. The bounded expiry above is the second, independent backstop for
 * whatever neither of those catches.
 */
export const attachCameraDragMenuGuard = (
  controls: DragEmitter,
  setSuppressed: (value: boolean) => void,
  subscribeLifecycle: SubscribeLifecycle = subscribePointerLifecycle
): (() => void) => {
  let dragging = false;
  // Tracks whether `setSuppressed(true)` actually fired for this bracket, so a
  // stationary press-and-release (no `control` event at all) never touches
  // the flag.
  let armed = false;
  let expiryTimeoutId: ReturnType<typeof setTimeout> | null = null;

  const clearExpiry = () => {
    if (expiryTimeoutId != null) {
      clearTimeout(expiryTimeoutId);
      expiryTimeoutId = null;
    }
  };

  const disarm = () => {
    dragging = false;
    clearExpiry();
    if (armed) {
      armed = false;
      setSuppressed(false);
    }
  };

  const renewExpiry = () => {
    clearExpiry();
    expiryTimeoutId = setTimeout(disarm, DRAG_MENU_SUPPRESS_EXPIRY_MS);
  };

  const onStart = () => {
    dragging = true;
  };
  const onControl = () => {
    if (!dragging) return;
    armed = true;
    setSuppressed(true);
    renewExpiry();
  };
  const onEnd = () => {
    disarm();
  };

  controls.addEventListener("controlstart", onStart);
  controls.addEventListener("control", onControl);
  controls.addEventListener("controlend", onEnd);

  // Force-disarm on focus loss, exactly as `NodeDragHandler.ts` force-ends a
  // node drag on the same events: a dropped `controlend` must never latch the
  // suppression on for the rest of the session.
  const unsubscribeLifecycle = subscribeLifecycle((event) => {
    if (event.type === "blur" || event.type === "visibilitychange") {
      disarm();
    }
  });

  return () => {
    controls.removeEventListener("controlstart", onStart);
    controls.removeEventListener("control", onControl);
    controls.removeEventListener("controlend", onEnd);
    unsubscribeLifecycle();
    disarm();
  };
};
