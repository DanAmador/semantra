import { printGrouping } from "@/entities/query/command/text/groupingGrammar";
import { resolveGroupingFlagHolders, type GroupingSpec } from "@/entities/query/model/grouping";
import { LIVE_GROUPING_HANDLE, LIVE_GROUPING_ID, isLiveGrouping, newGroupingId } from "@/entities/query/model/groupingIds";
import { handleBase, isGroupingQuery } from "@/entities/query/model/liveGrouping";
import { uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";

/**
 * The territory entry (#115): one durable system row. Before #124 its `enabled` switched
 * territories on and off; since #124 territories draw the Outline Grouping and the row only holds
 * the reach (`params.radius`), always switched off. The id prefix `territories:` is registered as
 * durable in `isSerializableQuery`.
 */
export const TERRITORIES_QUERY_ID = "territories:scene";

/**
 * What an old scene's territories showed: the `community` property (the brief's ruling for the
 * migration, #124). An old scene on data without that property loses its territories.
 */
export const LEGACY_OUTLINE_SPEC: GroupingSpec = { keys: [{ kind: "field", field: "community" }] };

/**
 * A scene saved before #124 with territories on (its territory entry switched on) becomes one
 * with a `group by community` Grouping line that outlines and does not arrange, so it draws what
 * it drew and moves nothing; with a Grouping already outlining, none is added. The entry is
 * switched off and keeps its reach, the per-scene setting it still holds.
 *
 * The line feeds the live Group by (scene-chrome R21). A scene with no Grouping line at all gets
 * the live line itself, outline only. Otherwise the line is minted listed, and
 * `migrateGroupingLines` (which runs next in `hydrateWorkspace`) turns the Scene's drawn line,
 * this one when it outlines, into the live one. A doc that already has the live line adds none:
 * the live line is the Scene's Group by.
 *
 * Pure, and run by `hydrateWorkspace` on the query set it restores, so the migration lands in
 * the very write that loads the scene: every load path (a share link, a restore, a boot before
 * React mounts) migrates the same way, and loading a workspace is never an undo step
 * (`queryHistoryStore.ts`), so neither is the migration. Returns the same array when there is
 * nothing to migrate.
 */
export const migrateLegacyTerritoryQueries = (queries: NamedQuery[]): NamedQuery[] => {
  const entryIndex = queries.findIndex((query) => query.id === TERRITORIES_QUERY_ID);
  const entry = queries[entryIndex];
  if (!entry || entry.enabled === false) return queries;

  const migrated = queries.map((query, index) => (index === entryIndex ? { ...query, enabled: false } : query));
  if (migrated.some(isLiveGrouping)) return migrated;
  const outlining = resolveGroupingFlagHolders(migrated.filter(isGroupingQuery), (query) => query.producer).outline;
  if (outlining) return migrated;

  const alone = !migrated.some(isGroupingQuery);
  const handles = new Set(migrated.map((query) => query.handle));
  const line: NamedQuery = {
    id: alone ? LIVE_GROUPING_ID : newGroupingId(),
    handle: uniqueHandle(alone ? LIVE_GROUPING_HANDLE : handleBase(LEGACY_OUTLINE_SPEC), handles),
    label: printGrouping(LEGACY_OUTLINE_SPEC),
    origin: alone ? "system" : "user",
    producer: {
      kind: "grouping",
      keys: LEGACY_OUTLINE_SPEC.keys.map((key) => ({ ...key })),
      arrange: false,
      outline: true,
    },
  };
  return [...migrated, line];
};
