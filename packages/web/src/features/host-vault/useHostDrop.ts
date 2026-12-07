import { useCallback, useState } from "react";
import { toast } from "sonner";

import { runHostCommand, type HostDropHandlers } from "./hostCommandRunner";

import { isEventInAppScope } from "@/shared/host/appScope";
import { getHost } from "@/shared/host/currentHost";

export const HOST_DROP_COPY = {
  over: "Drop to show only these in the Scene",
  unreadable: "These items could not be read from Obsidian.",
} as const;

/**
 * The drag is the host's and inside the app's scope. A drag from Obsidian's file explorer starts
 * outside the app's root; it is the app's once it is over the root, never while over Obsidian's own UI.
 */
const claims = (event: DragEvent): boolean => {
  const drops = getHost().drops;
  return drops !== undefined && isEventInAppScope(event) && drops.canRead(event);
};

/**
 * Folders and notes dragged from the host (Obsidian's file explorer) onto the Scene: the drop shows
 * only those, through the exclusive load (plugin spec §10). It goes the host commands' own way
 * ({@link runHostCommand}), so a drop on a vault still on its first import waits for it, and "is the
 * vault present" is asked in one place. Each handler says whether it claimed the event; a drag that
 * is not the host's is left to the Scene's file drop, untouched.
 */
export const useHostDrop = (): HostDropHandlers & { over: boolean } => {
  const [over, setOver] = useState(false);

  const onDragOver = useCallback((event: DragEvent): boolean => {
    if (!claims(event)) return false;
    event.preventDefault();
    setOver(true);
    return true;
  }, []);

  const onDragLeave = useCallback(() => setOver(false), []);

  const onDrop = useCallback((event: DragEvent): boolean => {
    const drops = getHost().drops;
    if (!drops || !claims(event)) return false;
    event.preventDefault();
    setOver(false);
    const items = drops.read(event);
    if (items) runHostCommand({ kind: "show-items", items });
    else toast.error(HOST_DROP_COPY.unreadable);
    return true;
  }, []);

  return { over, onDragOver, onDragLeave, onDrop };
};
