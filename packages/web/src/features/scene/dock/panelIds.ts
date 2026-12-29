import type { DrawerFace } from "@/features/datasets/drawer/datasetsDrawerStore";
import type { PanelId } from "@/shared/types/scene";

/**
 * Light tables about Panels, with no Panel component in sight: `panelCommands` (and through it
 * `openInspector`, which the keyboard map imports) reads these, never the registry (spec §6).
 */
export type { PanelId };

export const SCENE_PANEL_ID = "scene";

/** The inspector is the (renamed) Node Details Panel. */
export const INSPECTOR_PANEL_ID = "node-details" as const;

/**
 * Offered only with Developer tools on (spec R28); the registry's `devOnly` flags, pinned by
 * `panelRegistry.test.ts`. Scene Queries is everyone's Panel since ticket 072.
 */
export const DEV_ONLY_PANEL_IDS: ReadonlySet<PanelId> = new Set<PanelId>(["graph-changes", "seed"]);

/**
 * Whether an open of `id` is refused: a dev-only Panel while Developer tools are off (final review
 * F5). The seam's guard, so a caller that names one (a tour anchor, a deep link) cannot leak it.
 */
export const refusesDevOnlyPanel = (id: PanelId, devMode: boolean): boolean => !devMode && DEV_ONLY_PANEL_IDS.has(id);

/** The Panels menu's order (R28); a Panel not listed (a private pack's) comes after, in registration order. */
export const PANEL_ORDER: readonly PanelId[] = [
  "ask",
  "node-details",
  "timeline",
  "datasets",
  "connector-library",
  "physics",
  "hierarchy-explorer",
  "graph-changes",
  "seed",
];

/** The Panel that shows a drawer face. */
export const drawerFacePanel = (face: DrawerFace): "datasets" | "connector-library" =>
  face === "library" ? "connector-library" : "datasets";

/** The DOM id of a Panel's root (`PanelContent`), so a button can `aria-controls` it (spec §8, pre-flight P12). */
export const panelElementId = (id: PanelId): string => `semantra-panel-${id}`;

/** The Thin Layout's folded side group (spec §7). Here, not in namedLayouts.ts, so panelCommands stays light. */
export const THIN_GROUP_ID = "thin-side";
export const THIN_EDGE = "right" as const;
