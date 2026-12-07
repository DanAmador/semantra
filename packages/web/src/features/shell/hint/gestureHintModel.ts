/** One version of the hint: the full line, and a short one for narrower windows. */
export interface GestureHintCopy {
  full: string;
  short: string;
}

/**
 * How far the hint's TOP edge sits above the viewport's bottom edge once it's
 * showing (only while `fit.hint`: a Scene 48 rem wide and not short; `GestureHint.tsx`
 * renders nothing otherwise, so there's no box to clear there). Derived from the hint pill's own classes
 * in `GestureHint.tsx`: `py-1` (4px) + `border` (1px) top/bottom around its
 * tallest child, the `h-6` (24px) dismiss button = 34px tall, plus the scene
 * chrome zones' `p-3` (12px) bottom padding (`SceneChromeZones.tsx`)
 * before the hint's own top edge.
 *
 * M6 (`.scratch/launch/audit/graph-ux-audit.md`): `shared/ui/primitives/
 * sonner.tsx`'s `TOAST_BOTTOM_OFFSET_PX` leans on this number to keep the
 * toast stack from landing on top of the hint. Kept here, next to the
 * classes it's derived from, so a hint-layout change and this constant get
 * reviewed together; `sonner.tsx` can't import it back (shared/ may not
 * import up into features/, WCA-148), so the two are reconciled by a test
 * that imports both instead — see `GestureHint.test.tsx`.
 */
export const GESTURE_HINT_TOP_OFFSET_PX = 46;

/**
 * The one-line gesture hint on the scene (#83). The copy follows the camera
 * mapping in `useConfigureCameraControls.ts`:
 * - mouse, 3D: a left drag orbits and a right drag pans;
 * - mouse, 2D: rotation is locked, so a left drag pans too;
 * - touch (a coarse pointer): one finger orbits (pans in 2D), two fingers pan
 *   and pinch to zoom, and there is no right button to mention.
 * The short line (below `xl`) keeps only the moves, so it fits one line at 1024.
 */
export const gestureHintCopy = (
  dimensionality: 2 | 3,
  pointer: "fine" | "coarse" = "fine",
): GestureHintCopy => {
  if (pointer === "coarse") {
    return dimensionality === 2
      ? { full: "Drag to pan · Pinch to zoom", short: "Drag to pan · Pinch to zoom" }
      : {
          full: "Drag to orbit · Two fingers to pan · Pinch to zoom",
          short: "Drag to orbit · Two fingers to pan · Pinch to zoom",
        };
  }
  return dimensionality === 2
    ? {
        full: "Drag to pan · Scroll to zoom · Double-click to focus · Esc steps back",
        short: "Drag to pan · Scroll to zoom · Double-click to focus",
      }
    : {
        full: "Drag to orbit · Right-drag to pan · Scroll to zoom · Double-click to focus · Esc steps back",
        short: "Drag to orbit · Right-drag to pan · Scroll to zoom",
      };
};

export const GESTURE_HINT_DISMISSED_KEY = "semantra.scene.gestureHintDismissed";

/**
 * The viewer's own browser storage, or null where it is unavailable (private
 * windows, blocked site data, sandboxed previews) and the accessor throws.
 */
const viewerStorage = (): Storage | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

/** Has this viewer dismissed the hint before? False whenever storage is unreadable. */
export const readGestureHintDismissed = (): boolean => {
  try {
    return viewerStorage()?.getItem(GESTURE_HINT_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
};

/** Remember the dismissal; a storage failure only means the hint returns next visit. */
export const writeGestureHintDismissed = (): void => {
  try {
    viewerStorage()?.setItem(GESTURE_HINT_DISMISSED_KEY, "1");
  } catch {
    // Unavailable storage: the dismissal still holds for this page view.
  }
};
