import { useEffect, useRef } from "react";

import { readDrop, type Dropped } from "./droppedItems";

import { isClaimedFileDrop } from "@/features/datasets/drawer/fileDrag";
import type { HostDropHandlers } from "@/features/host-vault/hostCommandRunner";
import { inAppScope } from "@/shared/host/appScope";

const carriesFiles = (event: DragEvent): boolean =>
  Array.from(event.dataTransfer?.types ?? []).includes("Files");

/**
 * Keeps a file let go outside every drop zone out of the browser, while `enabled` (#204): the
 * browser's own answer to such a drop is to open the file in place of the app, which throws away
 * a Workspace that is not saved. The app's layout turns it on while the Scene is parked behind a
 * page, where the Scene's own drop target is off. A drag a zone already answered is left as the
 * zone set it; any other shows the "not here" cursor and its drop does nothing.
 */
export const useStrayFileDropGuard = (enabled: boolean): void => {
  useEffect(() => {
    if (!enabled) return;
    const guard = inAppScope((event: DragEvent) => {
      if (!carriesFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    });
    window.addEventListener("dragover", guard);
    window.addEventListener("drop", guard);
    return () => {
      window.removeEventListener("dragover", guard);
      window.removeEventListener("drop", guard);
    };
  }, [enabled]);
};

/**
 * File drags anywhere in the window, while `enabled`. Window-level so a drop lands
 * wherever the canvas and its chrome are, and so the browser never navigates away to
 * the dropped file. A drop some nested drop zone took (`claimFileDrop`) is left alone; one that was
 * only prevented is not, since the docked layout's panels prevent every drop, and so does the
 * stray-drop guard, bound on the window in whichever order. `onDragChange` drives the overlay; `onDropped` gets what was dropped, its files and its
 * folders (each the source of a vault to import, `readDropped`), in one call: a drop of a folder and files
 * is one import (`useGraphImport.importDropped`), since two started in one tick would skip the second.
 *
 * `host` hears every drag first (plugin spec §10: notes and folders dragged from Obsidian's
 * file explorer), on the window's way down. A drag it claims goes no further: no file import,
 * and no handler below it, the app's or the host's own panes (Obsidian would open the dragged
 * note in Semantra's pane), ever sees it. A drag it does not claim goes on exactly as before.
 */
export const useWindowFileDrop = ({
  enabled,
  onDragChange,
  onDropped,
  host,
}: {
  enabled: boolean;
  onDragChange: (dragging: boolean) => void;
  onDropped: (dropped: Dropped) => void;
  host?: HostDropHandlers;
}): void => {
  // Latest callbacks without re-binding the window listeners on every render.
  const handlers = useRef({ onDragChange, onDropped, host });
  handlers.current = { onDragChange, onDropped, host };

  useEffect(() => {
    if (!enabled) return;
    // The host's drag, counted like a file drag below; claimed on the window's way down (capture).
    let hostDepth = 0;
    const endHostDrag = () => {
      hostDepth = 0;
      handlers.current.host?.onDragLeave();
    };
    const onHostEnter = inAppScope((event: DragEvent) => {
      if (!handlers.current.host?.onDragOver(event)) return;
      hostDepth += 1;
      event.stopPropagation();
    });
    const onHostOver = inAppScope((event: DragEvent) => {
      if (!handlers.current.host?.onDragOver(event)) return;
      // Claimed with no enter seen (the host could name it only once it moved): its leave still ends it.
      hostDepth = Math.max(hostDepth, 1);
      event.stopPropagation();
    });
    const onHostLeave = inAppScope((event: DragEvent) => {
      if (hostDepth === 0) return;
      event.stopPropagation();
      hostDepth -= 1;
      if (hostDepth === 0) endHostDrag();
    });
    const onHostDrop = inAppScope((event: DragEvent) => {
      const claimed = handlers.current.host?.onDrop(event) ?? false;
      if (hostDepth > 0) endHostDrag();
      if (claimed) event.stopPropagation();
    });
    // A drag that ended anywhere (let go over the host's own UI, or cancelled) leaves no overlay behind.
    const onDragEnd = () => {
      if (hostDepth > 0) endHostDrag();
    };
    window.addEventListener("dragenter", onHostEnter, true);
    window.addEventListener("dragover", onHostOver, true);
    window.addEventListener("dragleave", onHostLeave, true);
    window.addEventListener("drop", onHostDrop, true);
    window.addEventListener("dragend", onDragEnd, true);
    // dragenter/dragleave fire per element crossed; count them to know when the drag left.
    let depth = 0;
    const onEnter = inAppScope((event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth += 1;
      handlers.current.onDragChange(true);
    });
    const onOver = inAppScope((event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    const onLeave = inAppScope((event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) handlers.current.onDragChange(false);
    });
    const onDrop = inAppScope((event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = 0;
      handlers.current.onDragChange(false);
      if (isClaimedFileDrop(event)) return;
      event.preventDefault();
      // Read inside the event: the browser empties what was dropped once the handler returns.
      readDrop(event.dataTransfer, (dropped) => {
        if (dropped.files.length > 0 || dropped.folders.length > 0) handlers.current.onDropped(dropped);
      });
    });
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onHostEnter, true);
      window.removeEventListener("dragover", onHostOver, true);
      window.removeEventListener("dragleave", onHostLeave, true);
      window.removeEventListener("drop", onHostDrop, true);
      window.removeEventListener("dragend", onDragEnd, true);
      if (hostDepth > 0) endHostDrag();
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
      handlers.current.onDragChange(false);
    };
  }, [enabled]);
};
