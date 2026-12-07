import { vaultNotePath } from "./vaultNodeAction";

import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { appScopeRoots } from "@/shared/host/appScope";
import type { HostPort } from "@/shared/host/hostPort";

/** The element previews anchor on: the Scene's host element, else the app's root. */
const sceneAnchor = (): HTMLElement | null => {
  const [root] = appScopeRoots();
  return root?.querySelector<HTMLElement>("[data-scene-host]") ?? root ?? null;
};

/**
 * Hovering a note node previews it in the host (ticket 011, R12). The Scene's hover is picked on the
 * GPU, so the real event handed over is the last pointer move; the host's own preview settings
 * (Obsidian's Page Preview: Mod held, its delay) decide the rest. A hover never opens or focuses
 * anything, and it asks for nothing while a button is held (a drag, an orbit) or a path is being
 * drawn: the node then under the pointer is not one the user is reading.
 */
export const startHoverPreview = (host: HostPort): (() => void) => {
  const hoverNote = host.hoverNote;
  if (!hoverNote) return () => undefined;
  let lastPointer: MouseEvent | null = null;
  const remember = (event: MouseEvent) => {
    lastPointer = event;
  };
  window.addEventListener("pointermove", remember, true);
  let shown: string | null = null;
  const unsubscribe = useHoverStore.subscribe((state) => {
    const ids = state.hoveredNodeIds;
    const path = ids.size === 1 ? vaultNotePath([...ids][0]!) : null;
    if (path === shown) return;
    shown = path;
    if (!path || !lastPointer || lastPointer.buttons !== 0) return;
    if (useInteractivePathStore.getState().isActive) return;
    const anchor = sceneAnchor();
    if (anchor) hoverNote.call(host, path, lastPointer, anchor);
  });
  return () => {
    window.removeEventListener("pointermove", remember, true);
    unsubscribe();
  };
};
