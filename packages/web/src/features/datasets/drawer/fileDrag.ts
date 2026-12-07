import type { DragEvent } from "react";

/** Whether a drag carries files (not text or a link dragged from the page). */
export const carriesFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes("Files");

/**
 * Drops a zone took. A prevented drop is not one: the docked layout's panels (dockview) prevent every drop let
 * go over them, the Scene's panel included, so `defaultPrevented` cannot say a zone has the files.
 */
const claimed = new WeakSet<Event>();

/**
 * Takes a file drop for this zone: kept out of the browser, and left alone by the Scene's window-level drop
 * (`useWindowFileDrop`), so one drop imports once.
 */
export const claimFileDrop = (event: { nativeEvent: Event; preventDefault: () => void }): void => {
  event.preventDefault();
  claimed.add(event.nativeEvent);
};

/** Whether a zone took this drop (`claimFileDrop`). */
export const isClaimedFileDrop = (event: Event): boolean => claimed.has(event);
