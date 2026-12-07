import { groupFoldQueryId } from "@/entities/query/command/groupFold";
import { printGrouping } from "@/entities/query/command/text/groupingGrammar";
import { resolveGroupingFlagHolders } from "@/entities/query/model/grouping";
import { LIVE_GROUPING_HANDLE, LIVE_GROUPING_ID, isLiveGrouping, isTourGrouping } from "@/entities/query/model/groupingIds";
import { isGroupingQuery, referencedGroupingIds, type GroupingQuery } from "@/entities/query/model/liveGrouping";
import { uniqueHandle, type NamedQuery } from "@/entities/query/model/namedQuery";
import type { QuerySequence } from "@/entities/query/model/querySequence";

/**
 * The newest of the lines: the one switched on last (`enabledSeq`), later in the list on a tie or
 * no stamp. The demo tour's own lines are left out: they are frozen copies a beat applies, never
 * a Group by the visitor chose.
 */
const newestLine = (lines: readonly GroupingQuery[]): GroupingQuery | undefined => {
  let newest: GroupingQuery | undefined;
  for (const candidate of lines) {
    if (isTourGrouping(candidate)) continue;
    const seq = candidate.producer.enabledSeq ?? Number.NEGATIVE_INFINITY;
    if (!newest || seq >= (newest.producer.enabledSeq ?? Number.NEGATIVE_INFINITY)) newest = candidate;
  }
  return newest;
};

/** The line `source` becomes in the live Group by's shape (spec §7.6 rule 1). */
const liveLineFrom = (
  source: GroupingQuery,
  held: { arrange: boolean; outline: boolean } | undefined,
  handle: string
): GroupingQuery => {
  const { keys, scope, groupColors, hiddenTerritories, paintNodes, enabledSeq } = source.producer;
  return {
    id: LIVE_GROUPING_ID,
    handle,
    label: printGrouping(source.producer),
    origin: "system",
    ...(source.enabled !== undefined ? { enabled: source.enabled } : {}),
    producer: {
      kind: "grouping",
      keys: keys.map((key) => ({ ...key })),
      ...(scope ? { scope } : {}),
      // Per flag, so the Scene keeps its look: arranges only if some line arranged it, outlines
      // only if some line outlined it. No line held a switch (Group was off): the line's own
      // switches, so switching Group on draws what it drew.
      arrange: held ? held.arrange : source.producer.arrange,
      outline: held ? held.outline : source.producer.outline,
      ...(enabledSeq !== undefined ? { enabledSeq } : {}),
      ...(hiddenTerritories ? { hiddenTerritories: [...hiddenTerritories] } : {}),
      ...(groupColors ? { groupColors: { ...groupColors } } : {}),
      ...(paintNodes !== undefined ? { paintNodes } : {}),
    },
  };
};

/**
 * A Workspace saved before the live Group by (scene-chrome spec §7.6, R26, CR10) lists its Group
 * by lines as queries. The line the Scene draws becomes the live Group by; a line something
 * references (a Group's hide, a path stop, a Timeline Block) stays as a frozen copy that draws
 * nothing; the rest are dropped, since what they drew lives on in the live line.
 *
 * 1. The line the Scene draws is the outline holder, else the arrange holder, else the newest
 *    line. The live line takes its keys, scope, `groupColors`, `hiddenTerritories` (the Groups
 *    whose territory the line hid), `paintNodes`, `enabledSeq` and `enabled`; arrange true only if
 *    some line arranged the Scene and outline only if some line outlined it (the Scene keeps its
 *    look), else, when none held a switch, the line's own; handle `groupby`, or the first free
 *    one when a kept query holds it.
 * 2. Every listed line something references stays as a copy with `arrange` and `outline` cleared
 *    and nothing else changed (the line that became live too, when it is referenced). The
 *    clearing is what keeps a copy from holding the Scene's look: the sweep never takes a copy
 *    that still arranges or outlines, so a kept line that did would stay listed forever.
 * 3. A line nothing references is dropped, the one that became live included.
 * 4. The fold of the line that became live (`group-fold:<old>`) moves to the live line's fold id;
 *    the fold of every other dropped line goes with its line (a "Folded" hide naming no line).
 *
 * A doc that has the live line is left alone, as is one with no Grouping line. The demo tour's
 * lines are copies by nature: they get rule 2 (a stored one that still arranged is cleared) but
 * never become the live line. Pure, run by `hydrateWorkspace` on the query set it restores in the
 * very write that loads the scene, like `legacyTerritories.ts`: every load path migrates the same
 * way and loading a Workspace is never an undo step. Returns the same array when there is nothing
 * to migrate.
 */
export const migrateGroupingLines = (
  queries: NamedQuery[],
  sequences: readonly QuerySequence[]
): NamedQuery[] => {
  if (queries.some(isLiveGrouping)) return queries;
  const lines = queries.filter(isGroupingQuery);
  if (lines.length === 0) return queries;

  // A tour line never holds the Scene's look here, even one an older build saved enabled and
  // arranging mid-tour: tour lines never become live.
  const holders = resolveGroupingFlagHolders(
    lines.filter((line) => !isTourGrouping(line)),
    (query) => query.producer
  );
  const holder = holders.outline ?? holders.arrange;
  const source = holder ?? newestLine(lines);

  const referenced = referencedGroupingIds(queries, sequences, lines);

  const kept = (query: NamedQuery): boolean => !isGroupingQuery(query) || referenced.has(query.id);
  const droppedFolds = new Set(
    lines.filter((line) => !kept(line) && line.id !== source?.id).map((line) => groupFoldQueryId(line.id))
  );
  const survivors = queries.filter(kept);
  const live = source
    ? liveLineFrom(
        source,
        holder ? { arrange: holders.arrange !== undefined, outline: holders.outline !== undefined } : undefined,
        uniqueHandle(LIVE_GROUPING_HANDLE, new Set(survivors.map((query) => query.handle)))
      )
    : undefined;

  const foldId = source ? groupFoldQueryId(source.id) : undefined;
  const out: NamedQuery[] = [];
  for (const query of queries) {
    if (live && source && query.id === source.id) out.push(live);
    if (!kept(query) || droppedFolds.has(query.id)) continue;
    if (isGroupingQuery(query)) {
      const { arrange, outline } = query.producer;
      out.push(arrange || outline ? { ...query, producer: { ...query.producer, arrange: false, outline: false } } : query);
    } else if (live && query.id === foldId) {
      out.push({ ...query, id: groupFoldQueryId(LIVE_GROUPING_ID), parentId: LIVE_GROUPING_ID });
    } else {
      out.push(query);
    }
  }
  const unchanged = out.length === queries.length && out.every((query, i) => query === queries[i]);
  return unchanged ? queries : out;
};
