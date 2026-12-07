import { generateUUID } from "@semantra/core";

/**
 * The ids a Grouping line and its Group effects are made under: named constructors and
 * predicates (AGENTS.md rule 10), so no surface builds or tests one of these ids by hand.
 *
 * A leaf module: it imports nothing from the query model, so `queryOrigin.ts` (which
 * `namedQuery.ts` re-exports from) and `groupEffects.ts` can both read it without closing an
 * import cycle through `liveGrouping.ts`.
 */

const GROUPING_ID_PREFIX = "grouping:";

/** The one live Group by (scene-chrome R21): how the Scene is grouped right now. */
export const LIVE_GROUPING_ID = `${GROUPING_ID_PREFIX}live`;

/** The live Group by's handle, taken unless a query already holds it. */
export const LIVE_GROUPING_HANDLE = "groupby";

/** Whether the query is the live Group by. */
export const isLiveGrouping = (query: { id: string }): boolean => query.id === LIVE_GROUPING_ID;

/** The id prefix of the demo tour's Grouping lines (`features/tour/demo/demoTour.ts` makes them). */
export const TOUR_GROUPING_ID_PREFIX = `${GROUPING_ID_PREFIX}tour-`;

/** Whether the query is one of the demo tour's Grouping lines, which are frozen copies a beat applies. */
export const isTourGrouping = (query: { id: string }): boolean => query.id.startsWith(TOUR_GROUPING_ID_PREFIX);

/** Named constructor: the id of a new Grouping line (a frozen copy, a command's line). */
export const newGroupingId = (): string => `${GROUPING_ID_PREFIX}${generateUUID()}`;

/** The id prefix of each effect a Group's own Tools make (`groupEffects.ts`). */
export const GROUP_EFFECT_PREFIX = {
  hide: "group-hide:",
  highlight: "group-highlight:",
} as const satisfies Record<string, string>;

/**
 * Whether the id is a Group effect query's. Its `parentId` is a reference to the Grouping line
 * (spec §7.2); the fold's `group-fold:` parent is not (`groupFold.ts`), so it is not named here.
 */
export const isGroupEffectId = (id: string): boolean =>
  id.startsWith(GROUP_EFFECT_PREFIX.hide) || id.startsWith(GROUP_EFFECT_PREFIX.highlight);
