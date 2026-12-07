import type { KeyboardEvent } from "react";

const MOVE_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

const isShown = (element: HTMLElement): boolean => element.getClientRects().length > 0;

/** The toolbar's focus stops, left to right: every shown, enabled button or link. */
export const toolbarStops = (toolbar: HTMLElement): HTMLElement[] =>
  [...toolbar.querySelectorAll<HTMLElement>("button, a[href]")].filter(
    (element) => !element.hasAttribute("disabled") && isShown(element),
  );

/**
 * Arrow keys move focus along the toolbar (ARIA toolbar pattern): Left and
 * Right step to the previous or next control, wrapping around; Home and End
 * jump to the ends. Tab still reaches every control as before.
 */
export const handleToolbarArrowKeys = (event: KeyboardEvent<HTMLElement>): void => {
  if (!MOVE_KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
  const stops = toolbarStops(event.currentTarget);
  const current = stops.indexOf(event.target as HTMLElement);
  if (current === -1 || stops.length === 0) return;

  const last = stops.length - 1;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? last
        : event.key === "ArrowRight"
          ? (current + 1) % stops.length
          : (current - 1 + stops.length) % stops.length;
  event.preventDefault();
  stops[next]?.focus();
};
