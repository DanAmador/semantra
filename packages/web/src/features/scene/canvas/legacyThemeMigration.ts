import { SCENE_DEFAULT_NODE_COLOR, SCENE_NODE_TYPE_PALETTE } from "./sceneTheme";

/**
 * Saved colours from before the paper theme (#128).
 *
 * Workspace docs and share links save every kind colour in full, so a doc
 * saved on the ember theme would bring its luminous kind colours back onto the
 * paper. This moves the untouched old defaults onto the paper ones and keeps
 * any colour the viewer set themselves. Pure; the visual style store applies
 * it when it hydrates. (Saved edge-state styles are no longer read at all:
 * link states are the renderer's own, see `sceneLook.ts`.)
 */

/** The ember theme's kind palette (index-aligned with `SCENE_NODE_TYPE_PALETTE`). */
export const LEGACY_NODE_TYPE_PALETTE = [
  "#2ABFD4",
  "#699EF5",
  "#B28FEF",
  "#E17CC2",
  "#F07F77",
  "#62C37A",
  "#39C3AE",
  "#D1AD41",
] as const;

/** The ember theme's untyped node colour. */
export const LEGACY_DEFAULT_NODE_COLOR = "#A79D91";

const sameColor = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const migrateTypeColor = (color: string): string => {
  const index = LEGACY_NODE_TYPE_PALETTE.findIndex((legacy) => sameColor(legacy, color));
  if (index >= 0) return SCENE_NODE_TYPE_PALETTE[index]!;
  if (sameColor(color, LEGACY_DEFAULT_NODE_COLOR)) return SCENE_DEFAULT_NODE_COLOR;
  return color;
};

/**
 * Saved kind colours on the paper theme: an old palette colour becomes the
 * paper colour at the same index (kinds stay distinct), the old untyped colour
 * becomes the new one, a colour the viewer picked is kept. Returns the input
 * object when nothing changed.
 */
export const migrateLegacyTypeColors = (typeColors: Record<string, string>): Record<string, string> => {
  let changed = false;
  const next: Record<string, string> = {};
  for (const [type, color] of Object.entries(typeColors)) {
    const migrated = migrateTypeColor(color);
    if (migrated !== color) changed = true;
    next[type] = migrated;
  }
  return changed ? next : typeColors;
};
