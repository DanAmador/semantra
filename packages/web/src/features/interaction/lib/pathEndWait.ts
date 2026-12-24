import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { getHost } from "@/shared/host/currentHost";

/**
 * In Obsidian a path that has its start waits for its end in a field (`PathEndField`): the end is
 * typed or clicked, the Scene's shortcuts rest, and that field is the one message on what to do.
 */
export const isPathEndFieldUp = (state = useInteractivePathStore.getState()): boolean =>
  getHost().preferredLayout === "thin" && state.isActive && state.startNodeId !== null;

/** The "No path to label yet" message, so the end field can take it down. */
export const NO_PATH_TOAST_ID = "no-path-to-label";
