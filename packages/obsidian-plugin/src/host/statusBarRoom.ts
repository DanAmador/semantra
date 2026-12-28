// packages/obsidian-plugin/src/host/statusBarRoom.ts

type Box = Pick<DOMRect, "top" | "bottom" | "left" | "right">;

/** How much of the pane's foot Obsidian's status bar lies over, in pixels; 0 when it is elsewhere or hidden. */
export const coveredByStatusBar = (pane: Box, bar: Box): number => {
  const beside = bar.right <= pane.left || bar.left >= pane.right || bar.right === bar.left;
  if (beside || bar.bottom <= pane.top || bar.top >= pane.bottom) return 0;
  return Math.ceil(pane.bottom - bar.top);
};

/** Longer than the sidebar takes to slide open. */
const SLIDE_MS = 500;

/**
 * Obsidian's status bar floats over the foot of the lowest panes, and the app's bottom controls stand there. While
 * the app is mounted, its element ends above the bar: a border, since the app's layers are absolute and would cover
 * padding. Returns the undo.
 */
export const keepAboveStatusBar = (pane: HTMLElement): (() => void) => {
  const view = pane.ownerDocument.defaultView;
  const bar = pane.ownerDocument.querySelector<HTMLElement>(".status-bar");
  if (!view || !bar) return () => {};
  const fit = () => {
    const covered = coveredByStatusBar(pane.getBoundingClientRect(), bar.getBoundingClientRect());
    pane.style.borderBottom = covered ? `${covered}px solid transparent` : "";
  };
  // A sidebar that opens slides into place after it has its size, which no size observer reports: look again then.
  let later = 0;
  const changed = () => {
    fit();
    view.clearTimeout(later);
    later = view.setTimeout(fit, SLIDE_MS);
  };
  // The pane changes size with the sidebar and the window; the bar with what it has to say, or when it is hidden.
  const watch = new view.ResizeObserver(changed);
  watch.observe(pane);
  watch.observe(bar);
  pane.ownerDocument.addEventListener("transitionend", fit);
  changed();
  return () => {
    watch.disconnect();
    view.clearTimeout(later);
    pane.ownerDocument.removeEventListener("transitionend", fit);
    pane.style.removeProperty("border-bottom");
  };
};
