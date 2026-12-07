/** The live signals `resolveShouldSuppressContextMenu` decides on. */
export interface ShouldSuppressContextMenuInputs {
  /** Whether this pointer adapter is the canvas-level one (vs. a node's own). */
  isCanvas: boolean;
  /**
   * True for the span of a camera drag (pan/orbit) that has moved the
   * camera (`interactionHubStore.ts`'s `cameraDragSuppressingContextMenu`,
   * armed by `cameraDragMenuGuard.ts`). Checked unconditionally: a camera
   * drag that ends over a node must not open that node's menu either.
   */
  cameraDragSuppressing: boolean;
  /**
   * The pre-existing, canvas-only, time-boxed suppression window
   * (`interactionHubStore.ts`'s `contextMenuSuppressUntil`), armed by a
   * node's own right mousedown so a drag off the node onto the canvas
   * doesn't also open the canvas's own menu. Only ever consulted for the
   * canvas adapter (`isCanvas`) — a node must never consult its own
   * pointerdown-armed suppression here, or a genuine, zero-movement
   * right-click suppresses its own menu (the C1 regression this split
   * guards against; see camera-verdict.md).
   */
  contextMenuSuppressed: boolean;
  pointerType: string;
  /** Whether more than one touch pointer is currently active. */
  multiTouchActive: boolean;
}

/**
 * Whether a pointer-up's right-click context menu should be suppressed.
 * Pure and exported so both `usePointerAdapter.ts` (the real call site) and
 * its tests exercise the exact same decision — no hand-kept mirror to drift
 * out of sync with a future edit to the real order.
 *
 * Order matters and is load-bearing:
 * 1. The camera-drag signal is checked first, unconditionally, so it covers
 *    both the canvas AND every node adapter.
 * 2. Only then does `isCanvas` gate the pre-existing suppression window —
 *    a node adapter must return before ever consulting it.
 */
export const resolveShouldSuppressContextMenu = ({
  isCanvas,
  cameraDragSuppressing,
  contextMenuSuppressed,
  pointerType,
  multiTouchActive,
}: ShouldSuppressContextMenuInputs): boolean => {
  if (cameraDragSuppressing) return true;
  if (!isCanvas) return false;
  if (contextMenuSuppressed) return true;
  if (pointerType === "touch" && multiTouchActive) return true;
  return false;
};
