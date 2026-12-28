import type { TourAnchorKey } from "@/entities/query/model/querySequence";
import type { SceneFit } from "@/features/shell/zones/sceneFit";

/**
 * What can stand on the bar or in the overflow. Undo, Redo and Fit are overflow rows (keys at a
 * desktop; a phone has Undo on the bar), the shortcuts and the account are overflow rows, and Blueprint,
 * Capture, Labels and 2D/3D are View's rows (ticket quiet-scene/132); the Blueprint is a bar button
 * again (quiet-scene/163).
 */
export type ToolbarItemId = "palette" | "share" | "order" | "blueprint" | "undo" | "redo" | "fit" | "shortcuts" | "account";

/** One place on the bar, left to right: an item, the overflow button, Group, or View. */
export type ToolbarSlot = ToolbarItemId | "overflow" | "group" | "view";

export interface ToolbarItems {
  /** The items on the bar, in order. */
  bar: ToolbarItemId[];
  /** What the fit folded into the overflow, and what only the overflow holds, in the overflow's order. */
  overflow: ToolbarItemId[];
  /**
   * The whole bar, left to right: the command palette's button, Blueprint, Undo (a phone's only), Group,
   * Order by, View, Share, then the overflow button (always: Fit, Redo and the shortcuts are in it). `SceneToolbar`
   * renders exactly this, so the order is stated once. Group and View are never items: they never fold.
   */
  layout: ToolbarSlot[];
}

/**
 * What the toolbar carries at a Scene fit and what it folds into the overflow (spec §2 and R3, R4).
 * `has` says what exists at all: the account slot is not in the static demo, Share is not in the
 * local-only public plugin (ticket 292; on unless `share` is false), and only a phone keeps
 * Undo on the bar (a desktop has Cmd-Z). A flag off moves an item from `bar` to `overflow`.
 */
export const toolbarItems = (fit: SceneFit, has: { account: boolean; phone: boolean; share?: boolean }): ToolbarItems => {
  const undoOnBar = has.phone && fit.undoOnBar;
  const share = has.share !== false;
  const bar: ToolbarItemId[] = [
    ...(fit.paletteOnBar ? (["palette"] as const) : []),
    ...(undoOnBar ? (["undo"] as const) : []),
    ...(fit.orderOnBar ? (["order", "blueprint"] as const) : []),
    ...(share && fit.shareOnBar ? (["share"] as const) : []),
  ];
  const overflow: ToolbarItemId[] = [
    ...(fit.paletteOnBar ? [] : (["palette"] as const)),
    ...(!share || fit.shareOnBar ? [] : (["share"] as const)),
    ...(fit.orderOnBar ? [] : (["order", "blueprint"] as const)),
    ...(undoOnBar ? [] : (["undo"] as const)),
    "redo",
    "fit",
    "shortcuts",
    ...(has.account ? (["account"] as const) : []),
  ];

  const layout: ToolbarSlot[] = [
    ...bar.filter((id) => id === "palette"),
    ...bar.filter((id) => id === "blueprint"),
    ...bar.filter((id) => id === "undo"),
    "group",
    ...bar.filter((id) => id === "order"),
    "view",
    ...bar.filter((id) => id === "share"),
    "overflow",
  ];
  return { bar, overflow, layout };
};

/** The tour anchor each folded control carries when it stands on the bar (spec R35). */
const TOUR_KEY: Partial<Record<ToolbarItemId, TourAnchorKey>> = {
  palette: "command-palette",
  share: "share",
  blueprint: "blueprint-toggle",
};

/**
 * The overflow button's `data-tour-folded` value: the space-separated anchor keys of the controls it
 * holds, so a tour beat whose anchor folded points at the ⋯ (`anchorSelector`). Undefined when none.
 */
export const foldedTourKeys = (overflow: readonly ToolbarItemId[]): string | undefined => {
  const keys = overflow.flatMap((id) => TOUR_KEY[id] ?? []);
  return keys.length > 0 ? keys.join(" ") : undefined;
};
