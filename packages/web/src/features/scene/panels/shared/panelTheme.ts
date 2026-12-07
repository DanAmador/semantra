// Design tokens for consistent, compact panel styling.

export const panelSpacing = {
  gap: "gap-1.5 sm:gap-2",
  headerPadding: "px-2.5 py-1.5",
  contentPadding: "px-2.5 pb-2.5 pt-1",
  sectionPadding: "p-2.5",
} as const;

// Header bar heights kept tight to reclaim wasted vertical space.
export const PANEL_HEADER_HEIGHT_DESKTOP = 32;
export const PANEL_HEADER_HEIGHT_MOBILE = 36;
