import { resolveProducerTargets } from "../resolveProducerTargets";

import type { GroupingQueryLine } from "./groupingMembership";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import { isConsoleLine } from "@/entities/query/model/consoleLine";
import type { GroupingSpec } from "@/entities/query/model/grouping";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { isQueryFolder } from "@/entities/query/model/queryOrigin";
import { consoleLineText, handleLookup } from "@/features/scene/query-explorer/builder/consoleLineText";

/**
 * The query lines a `queries` Grouping key sorts by: which of a person's query lines are Groups, in
 * what order, and what each holds. Read from the query list and the result registry, and handed
 * to `computeGroupingMembership` as plain data (`options.queryLines`).
 *
 * A line is a Group when it is a person's query line (`isConsoleLine`), switched on, not a Grouping line
 * (a Grouping sorts the Scene; it holds no nodes of its own), not a Query folder, and not a hide
 * (a hidden node is gone, not a place to belong to). Query-store order is the list order.
 */
const isGroupingQueryLine = (query: NamedQuery): boolean =>
  isConsoleLine(query) &&
  query.enabled !== false &&
  query.producer.kind !== "grouping" &&
  !isQueryFolder(query) &&
  query.action !== "hide";

/** Whether a Grouping has a `queries` key, so its Groups depend on the query lines and not only the graph. */
export const hasQueriesKey = (spec: Pick<GroupingSpec, "keys">): boolean =>
  spec.keys.some((key) => key.kind === "queries");

const AUTOGEN_HANDLE_PREFIX = "autogen_";

/**
 * The line's name: its label, else its text as the query grammar prints it, else its handle (a typed
 * one; an `autogen_*` handle is machinery's, not a name), else its id. Lazy: a labelled line is
 * never serialized.
 */
const lineLabel = (query: NamedQuery, handleForResultId: ReturnType<typeof handleLookup>): string =>
  query.label?.trim() ||
  consoleLineText(query, handleForResultId) ||
  (query.handle && !query.handle.startsWith(AUTOGEN_HANDLE_PREFIX) ? query.handle : "") ||
  query.id;

/**
 * What a line holds. A pipeline registers no result: it is walked live (`resolveProducerTargets`,
 * cached per topology and attribute version, so the same Set comes back while nothing it reads
 * changed). Any other producer reads its registry record, the very Set `resolveProducerTargets`
 * would copy; kept uncopied so its identity says whether the result was worked out again.
 */
export const queryLineNodes = (brain: GraphologyBrain, query: NamedQuery): ReadonlySet<string> =>
  query.producer.kind === "pipeline"
    ? (resolveProducerTargets(brain, query)?.nodes ?? new Set<string>())
    : queryResultNodeIds(resultIdForNamedQuery(query));

// The last Set each line handed out. A pipeline that reads another query's result (`@handle`) is
// worked out again on every named-query-store write (`evaluatePipelineCached`), so it returns a
// new Set with the same members; handing back the previous one keeps its identity, so the
// signature below, and everything cached by it, holds still until the members really change.
const lastNodes = new Map<string, ReadonlySet<string>>();

const sameMembers = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
};

const stableNodes = (lineId: string, nodes: ReadonlySet<string>): ReadonlySet<string> => {
  const previous = lastNodes.get(lineId);
  if (previous && sameMembers(previous, nodes)) return previous;
  lastNodes.set(lineId, nodes);
  return nodes;
};

/** The Groups-to-be, in list order: each line with the nodes it holds. */
export const groupingQueryLines = (
  brain: GraphologyBrain,
  queries: readonly NamedQuery[]
): GroupingQueryLine[] => {
  const handleForResultId = handleLookup(queries);
  const lines = queries.filter(isGroupingQueryLine).map((query) => ({
    id: query.id,
    label: lineLabel(query, handleForResultId),
    nodes: stableNodes(query.id, queryLineNodes(brain, query)),
  }));
  // Let go of lines that are gone.
  if (lastNodes.size > lines.length) {
    const live = new Set(lines.map((line) => line.id));
    for (const id of lastNodes.keys()) if (!live.has(id)) lastNodes.delete(id);
  }
  return lines;
};

// A result is replaced, never changed in place, when it is worked out again, so a set's identity
// says whether a line's result changed without comparing its nodes.
let nextSetId = 0;
const setIds = new WeakMap<ReadonlySet<string>, number>();
const setIdOf = (nodes: ReadonlySet<string>): number => {
  let id = setIds.get(nodes);
  if (id === undefined) {
    id = nextSetId;
    nextSetId += 1;
    setIds.set(nodes, id);
  }
  return id;
};

/**
 * What a `queries` Grouping's Groups depend on: the lines (which, in what order), their labels,
 * and each result's identity. Equal signatures give equal Groups, so it is the cache key for the
 * membership and what `useActiveGroupings` watches.
 */
export const queryLinesSignature = (lines: readonly GroupingQueryLine[]): string =>
  lines.map((line) => `${line.id}\u0000${line.label}\u0000${setIdOf(line.nodes)}`).join("\u0001");
