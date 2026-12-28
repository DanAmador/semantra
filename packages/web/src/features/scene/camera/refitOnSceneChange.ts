import { refitIfStillFitted } from "@/features/scene/camera/fitCameraToGraph";
import { framingInsetsFromObstructions } from "@/features/scene/camera/freeAreaFraming";
import { useSceneObstructionsStore, type SceneObstructions } from "@/features/shell/obstructions/sceneObstructions";
import { clearTimeout, setTimeout } from "@/shared/lib/timers";

/** Quiet time after the last change before the graph is fitted again (a window drag fires many). */
export const REFIT_SETTLE_MS = 120;

/** What a frame depends on: the Scene's size and the share of it chrome covers on each side. */
export const frameKey = (o: SceneObstructions | null): string | null => {
  if (!o || !(o.width > 0) || !(o.height > 0)) return null;
  const insets = framingInsetsFromObstructions(o);
  const shares = [insets.top, insets.right, insets.bottom, insets.left].map((n) => n.toFixed(2));
  return [Math.round(o.width), Math.round(o.height), ...shares].join("|");
};

/**
 * Keeps the graph centred in what is left of the Scene (#205): when the
 * measured box or its free area changes, re-fits if the camera is still on a
 * Fit's frame (`refitIfStillFitted`). The first measure is no change.
 * Returns the unsubscribe.
 */
export const watchSceneFrame = (): (() => void) => {
  let key = frameKey(useSceneObstructionsStore.getState().obstructions);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = useSceneObstructionsStore.subscribe((state) => {
    const next = frameKey(state.obstructions);
    if (next === key) return;
    const first = key === null;
    key = next;
    if (first || next === null) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      refitIfStillFitted();
    }, REFIT_SETTLE_MS);
  });
  return () => {
    unsubscribe();
    if (timer !== null) clearTimeout(timer);
  };
};
