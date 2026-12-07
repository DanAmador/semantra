import { useSyncExternalStore } from "react";

import { isEmbedded } from "@/shared/host/currentHost";

/** Below Tailwind's `sm` (640 px) the Scene takes its phone layout: the Panel sheet, the phone's chrome (#129). */
export const PHONE_QUERY = "(max-width: 639.98px)";

const media = (): MediaQueryList | null =>
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(PHONE_QUERY)
    : null;

const subscribe = (listener: () => void): (() => void) => {
  const list = media();
  list?.addEventListener?.("change", listener);
  return () => list?.removeEventListener?.("change", listener);
};

// Inside a host (Obsidian, desktop only) a narrow pane is Thin, never a phone: the window's width
// says nothing about the pane, and the phone layout has no dock. The host is set before mount.
const getSnapshot = (): boolean => (isEmbedded() ? false : (media()?.matches ?? false));

export const useIsPhone = (): boolean => useSyncExternalStore(subscribe, getSnapshot, () => false);
