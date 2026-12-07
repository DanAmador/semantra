import { groupingFlagHolders } from "@/entities/query/command/groupingCommands";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { QueryProjection } from "@/entities/query/model/queryProjection";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { TERRITORIES_QUERY_ID } from "@/entities/workspace/legacyTerritories";
import { clamp } from "@/shared/lib/math";

/**
 * Territories draw the Outline Grouping (#124): whether they show, and what they outline, is the
 * Grouping line holding the Outline switch (`entities/query/command/groupingCommands.ts`). Nothing
 * here switches territories on or off.
 *
 * What remains is ONE durable system row holding the reach, a per-scene setting: `params.radius`.
 * It saves with the scene like every other query and nothing holds it in component state. The
 * row carries no `action`, so derivation never paints from it, and it is always switched off:
 * its `enabled` meant "territories on" before #124, so loading an old scene whose row is still
 * on migrates it to a Grouping line, inside the load (`entities/workspace/legacyTerritories.ts`).
 *
 * The id prefix `territories:` is registered as durable in `isSerializableQuery`
 * (`entities/query/model/queryOrigin.ts`).
 */
export { TERRITORIES_QUERY_ID };

/** Reach, as a multiple of the typical distance between neighbouring nodes. */
export const DEFAULT_TERRITORY_REACH = 1.5;
export const TERRITORY_REACH_MIN = 0.5;
export const TERRITORY_REACH_MAX = 4;
export const TERRITORY_REACH_STEP = 0.1;

const clampReach = (reach: number): number =>
  Math.round(clamp(reach, TERRITORY_REACH_MIN, TERRITORY_REACH_MAX) * 100) / 100;

const buildTerritoriesQuery = (reach: number): NamedQuery => ({
  id: TERRITORIES_QUERY_ID,
  // The id doubles as the handle: a colon never appears in a handle a user can
  // mint, so this row can never take over (or be taken over by) a user query.
  handle: TERRITORIES_QUERY_ID,
  label: "Territory reach",
  origin: "system",
  // View machinery, so filters that read only the role never take it for a user query.
  role: "system-projection",
  enabled: false,
  producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
  params: { radius: reach },
});

const findTerritoriesQuery = (queries: readonly NamedQuery[]): NamedQuery | undefined =>
  queries.find((query) => query.id === TERRITORIES_QUERY_ID);

/** How far a territory reaches, as the query set declares it; the default when there is no row. */
export const selectTerritoryReach: QueryProjection<number> = (queries) => {
  const radius = findTerritoriesQuery(queries)?.params?.radius;
  return typeof radius === "number" && Number.isFinite(radius) ? clampReach(radius) : DEFAULT_TERRITORY_REACH;
};

const NO_HIDDEN_TERRITORIES: readonly string[] = Object.freeze([]);

/** The Outline line's hidden territories (the legend's category eye, #129); none when nothing outlines. */
export const selectOutlineHiddenTerritories: QueryProjection<readonly string[]> = (queries) =>
  groupingFlagHolders(queries).outline?.producer.hiddenTerritories ?? NO_HIDDEN_TERRITORIES;

const NO_GROUP_COLORS: Readonly<Record<string, string>> = Object.freeze({});

/** The Outline line's Group colours (the Group row menu, #213); none when nothing outlines. */
export const selectOutlineGroupColors: QueryProjection<Readonly<Record<string, string>>> = (queries) =>
  groupingFlagHolders(queries).outline?.producer.groupColors ?? NO_GROUP_COLORS;

/** Whether some enabled Grouping holds the Outline switch, so territories are drawn. */
export const selectOutlineHeld: QueryProjection<boolean> = (queries) =>
  groupingFlagHolders(queries).outline !== undefined;

/** Set how far a territory reaches, as a multiple of the typical node spacing. */
export const setTerritoryReach = (reach: number): void => {
  const store = useNamedQueryStore.getState();
  const next = clampReach(reach);
  if (findTerritoriesQuery(store.queries)) {
    store.updateParams(TERRITORIES_QUERY_ID, { radius: next });
    return;
  }
  store.upsert(buildTerritoriesQuery(next));
};
