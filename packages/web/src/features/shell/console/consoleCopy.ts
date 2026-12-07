/** The Group control's and the Groups tab's plain-word copy (#129). No em dashes, no engine words. */

/**
 * A Group count as the Group menu and the Groups tab show it: a number, or `"counting"` while the algorithm it needs
 * has no result yet (#126: one on its way from the grouping Worker, or a Louvain nobody has run),
 * shown as quiet words, never a guess and never a bare "…" (a screen reader says nothing useful).
 */
export type GroupCount = number | "counting";

export const NOT_COUNTED_YET = "not counted yet";

export const groupCountLabel = (count: GroupCount): string =>
  count === "counting" ? NOT_COUNTED_YET : `${count} ${count === 1 ? "group" : "groups"}`;

/** The Groups tab when nothing lists the Groups (scene-chrome R15): the switches are the Group menu's. */
export const GROUPS_NEED_SWITCH_HINT = "Turn on Arrange or Outline in the Group menu to list the Groups.";

/** The Groups tab's Show all / Hide all row (R17): "All shown", else "<shown> of <total> shown". */
export const groupsShownLabel = (shown: number, total: number): string =>
  shown === total ? "All shown" : `${shown} of ${total} shown`;
