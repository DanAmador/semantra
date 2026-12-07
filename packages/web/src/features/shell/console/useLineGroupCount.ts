import { useMemo, useSyncExternalStore } from "react";

import type { GroupCount } from "./consoleCopy";
import { groupingRegionCount } from "./groupCounts";
import { specOfLine } from "./GroupingKeyWords";
import { regionCount } from "./legendRows";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import type { GroupingQuery } from "@/entities/query/command/groupingCommands";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { groupingSpecKey } from "@/entities/query/model/grouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import type { GroupingResult } from "@/features/scene/derivation/groupings/activeGroupings";
import {
  groupingQueryLines,
  hasQueriesKey,
  queryLinesSignature,
} from "@/features/scene/derivation/groupings/groupingQueryLines";
import { useGroupingAlgorithmRevision } from "@/features/scene/derivation/groupings/useGroupingAlgorithmRevision";
import { useGroupingKeyVocabulary } from "@/features/scene/derivation/groupings/useGroupingKeyVocabulary";

const subscribeNothing = (): (() => void) => () => undefined;

const subscribeQueryLines = (notify: () => void): (() => void) => {
  const offQueries = useNamedQueryStore.subscribe(notify);
  const offResults = queryResultRegistry.subscribe(notify);
  return () => {
    offQueries();
    offResults();
  };
};

// The signature last worked out, and what it was worked out from. A render (or a notify) with
// none of these changed reads the answer back without walking the query lines again; the brain's
// topology version stands for the graph, as it does for the cached pipeline results. A condition
// on a paint attribute (isDimmed, active, ...) bumps none of these keys, so a switchless queries
// line's count can lag until the next query, registry or topology change (accepted trade-off).
let lastSignature: {
  queries: readonly NamedQuery[];
  brain: GraphologyBrain;
  topology: number;
  results: number;
  value: string;
} | null = null;

const currentQueryLinesSignature = (): string => {
  const { brain } = useGraphStore.getState();
  const { queries } = useNamedQueryStore.getState();
  const topology = brain.topologyVersion;
  const results = queryResultRegistry.revision;
  const last = lastSignature;
  if (last && last.queries === queries && last.brain === brain && last.topology === topology && last.results === results) {
    return last.value;
  }
  const value = queryLinesSignature(groupingQueryLines(brain, queries));
  lastSignature = { queries, brain, topology, results, value };
  return value;
};

/**
 * What a `queries` key's count depends on besides the graph: the query lines, their order and
 * labels, and each result's identity (`queryLinesSignature`). Empty for any other line, which
 * subscribes to nothing and works out nothing. Cached on what it is read from, so a render with
 * nothing changed does no work.
 */
const useQueryLinesSignature = (watching: boolean): string =>
  useSyncExternalStore(watching ? subscribeQueryLines : subscribeNothing, () =>
    watching ? currentQueryLinesSignature() : ""
  );

/**
 * How many Groups the line draws: from the engine's active result when the line holds a switch
 * (already computed off the render path), else counted on demand and cached per topology. An
 * algorithm Grouping before its first result reads `"counting"` (#126); while a newer graph's
 * result is on its way it counts the Groups drawn, the last result's.
 */
export const useLineGroupCount = (line: GroupingQuery, result: GroupingResult | undefined): GroupCount | null => {
  const brain = useGraphStore((state) => state.brain);
  // Re-read on topology change: the vocabulary hook re-renders exactly then.
  const vocabulary = useGroupingKeyVocabulary();
  // And when an algorithm's result lands, for a line counted on demand.
  const algorithms = useGroupingAlgorithmRevision();
  const specKey = groupingSpecKey(line.producer);
  // A `queries` key's Groups follow the query lines, which the topology does not say.
  const queryLines = useQueryLinesSignature(hasQueriesKey(line.producer));
  return useMemo(() => {
    if (result && groupingSpecKey(result.spec) === specKey) {
      return result.pending === "first" ? "counting" : regionCount(result);
    }
    if (brain.graph.order === 0) return null;
    return groupingRegionCount(brain, specOfLine(line));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `vocabulary`, `algorithms` and `queryLines` are cache-busts; `specKey` stands for the line's spec.
  }, [brain, vocabulary, algorithms, queryLines, specKey, result]);
};
