import { addIcon } from "obsidian";

/** Semantra's own icon, for the ribbon, the tab and the file menu (ticket 322): the mark's three linked nodes. */
export const SEMANTRA_ICON = "semantra";

// Obsidian draws an added icon in a 100 × 100 box, in the text's colour.
const SVG =
  '<path d="M20 28L80 36L48 80" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>' +
  '<circle cx="20" cy="28" r="15" fill="currentColor"/><circle cx="80" cy="36" r="15" fill="currentColor"/><circle cx="48" cy="80" r="15" fill="currentColor"/>';

export const addSemantraIcon = (): void => addIcon(SEMANTRA_ICON, SVG);
