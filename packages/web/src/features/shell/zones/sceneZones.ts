/**
 * The scene chrome's layout zones. Every overlay on the scene mounts into
 * exactly ONE zone, and the zones tile the viewport without overlapping, so no
 * piece of chrome can land on top of another (#83, absorbs #79).
 *
 * ```
 * +---------------+--------------------------+
 * | top-left      |                top-right |  brand card | toolbar, view cube
 * +--------------------------+---------------+
 * |                          |   right-dock  |  the selection chip
 * +--------------------------+---------------+
 * |                 timeline                 |  path and run chips, the selection chip (narrow Scenes)
 * +---------------------+--------------------+
 * | bottom-left         |       bottom-right |  legend, hint | jobs popup, jobs, physics
 * +---------------------+--------------------+
 * ```
 *
 * Every row except the middle one sizes to its content and the middle row takes what is
 * left, so a taller band shrinks it instead of sliding under it. Once
 * it has nothing left to give, the bottom row is held to the screen and
 * the Filters card scrolls inside it (#200). The bottom row has no middle: the query bar that sat
 * there is gone (ticket 073); queries are typed in the command palette (Cmd-K, `/`, the top bar's
 * button) and listed in the Scene Queries Panel. The
 * "timeline" band keeps its id (scene-ux R24) but no longer holds the Timeline, which is a Panel
 * (scene-ux §3): it holds the path and run chips and, in a Scene under 48 rem, the selection chip.
 * It gets its own full-width band so it never squeezes the bottom row's side columns.
 *
 * The corner rule (spec R1): every bar keeps its corner at every width and shrinks sideways. The top
 * row never wraps (`TOP_ROW_CLASS`) and the bottom row is always one row of two columns
 * (`BOTTOM_ROW_CLASS`); no zone moves into another's place, whatever the Scene's width. What does not
 * fit folds inside its own bar (`sceneFit.ts`). The zones sit in the document in the order they are
 * seen, left then right, so Tab walks them as they read.
 */
/** The top row: the strip left, the toolbar right, never wrapping. The strip's zone shrinks, the toolbar's does not. */
export const TOP_ROW_CLASS = "flex min-w-0 flex-nowrap items-start justify-between gap-3";

/** The folded Filters icon's box (scene-chrome R12): 42 px, 48 on a phone. Read by `chromeBudget.test.ts`. */
export const FOLDED_ICON_CLASS = { desktop: "h-[42px] min-w-[42px]", phone: "h-12 min-w-12" } as const;

/**
 * The bottom row: one grid of two columns at every width, the zones in document order left then right,
 * held apart to the Scene's corners.
 */
export const BOTTOM_ROW_CLASS =
  "grid min-w-0 grid-cols-[minmax(0,auto)_minmax(0,auto)] grid-rows-[minmax(0,1fr)] items-end justify-between gap-3";

export type SceneZoneId =
  | "top-left"
  | "top-right"
  | "right-dock"
  | "timeline"
  | "bottom-left"
  | "bottom-right";

export const SCENE_ZONE_IDS: readonly SceneZoneId[] = [
  "top-left",
  "top-right",
  "right-dock",
  "timeline",
  "bottom-left",
  "bottom-right",
];

/** Every piece of scene chrome that mounts into a zone. */
export type SceneChromeId =
  | "brand-card"
  | "shared-scene-notice"
  | "vault-shown"
  | "toolbar"
  | "view-cube-slot"
  | "inspector"
  | "kind-legend"
  | "gesture-hint"
  | "path-banner"
  | "walk-hint"
  | "run-feedback"
  | "selection-chip"
  | "job-popup"
  | "jobs"
  | "simulation";

/**
 * The single assignment table. Array order within a zone is stacking order,
 * top to bottom.
 */
export const SCENE_CHROME_ZONES: Readonly<Record<SceneChromeId, SceneZoneId>> = {
  "brand-card": "top-left",
  "shared-scene-notice": "top-left",
  toolbar: "top-right",
  "view-cube-slot": "top-right",
  // The selection chip (#86); the Inspector itself is a Panel beside the Scene (spec §3).
  inspector: "right-dock",
  "kind-legend": "bottom-left",
  "gesture-hint": "bottom-left",
  "path-banner": "timeline",
  // The arrow keys' directed walk (ticket semantra/obsidian-demo/152): one line while a walk stands.
  "walk-hint": "timeline",
  // What the plugin's pane shows, with the way back to the whole vault (ticket 318). Here for the
  // width: the top row would cut its words off in Obsidian's sidebar.
  "vault-shown": "timeline",
  "run-feedback": "timeline",
  // A narrow Scene's selection chip, off Scene Queries (#86).
  "selection-chip": "timeline",
  // The app's imports (070), one popup above the jobs pill.
  "job-popup": "bottom-right",
  jobs: "bottom-right",
  // The layout presets and pause, back in their corner (owner, S1 live test).
  simulation: "bottom-right",
};

const CHROME_ORDER = Object.keys(SCENE_CHROME_ZONES) as SceneChromeId[];

/** The chrome that mounts into `zone`, in stacking order. */
export const chromeForZone = (zone: SceneZoneId): SceneChromeId[] =>
  CHROME_ORDER.filter((id) => SCENE_CHROME_ZONES[id] === zone);

/** On the zones grid root, which covers the whole scene (and so the canvas). */
export const SCENE_ZONES_ATTR = "data-scene-zones";
export const SCENE_ZONE_ATTR = "data-scene-zone";
export const SCENE_CHROME_ATTR = "data-scene-chrome";
