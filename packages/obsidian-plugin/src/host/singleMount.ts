// packages/obsidian-plugin/src/host/singleMount.ts

/**
 * Which Semantra view holds the app (F1). The app keeps module-level state (its host, its scope, the
 * glue's listeners), so one plugin load mounts it once: a second view (Split right, a restored
 * workspace with two) shows a placeholder instead of mounting over the first.
 */
export interface MountSlot<T> {
  /** Take the mount; true when `owner` holds it now (it was free, or `owner` had it already). */
  claim(owner: T): boolean;
  /** Let go of the mount; a view that does not hold it changes nothing. */
  release(owner: T): void;
  holder(): T | null;
}

export const createMountSlot = <T>(): MountSlot<T> => {
  let held: T | null = null;
  return {
    claim: (owner) => {
      if (held !== null && held !== owner) return false;
      held = owner;
      return true;
    },
    release: (owner) => {
      if (held === owner) held = null;
    },
    holder: () => held,
  };
};

/**
 * What a view opening does: mount the app, or show a placeholder. A view in a popout window never
 * mounts, since the app's window and document listeners belong to the main window.
 */
export const planMount = (where: { inMainWindow: boolean; heldElsewhere: boolean }): "mount" | "elsewhere" | "popout" => {
  if (!where.inMainWindow) return "popout";
  return where.heldElsewhere ? "elsewhere" : "mount";
};

export const PLACEHOLDER_COPY = {
  elsewhere: "Semantra is open in another tab.",
  popout: "Semantra runs in the main window.",
  goTo: "Go to it",
} as const;
