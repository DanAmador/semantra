import { useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useGraphStore, useGraphEvents } from "@/entities/brain/store";
import { scoreAnchorSimilarity } from "@/entities/query/lib/embedding/anchorSink";
import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import { parseImportedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { scoreByNoteGroup, scoreByStoredAnchor } from "@/entities/query/lib/importedConnector/meaning";
import { meaningPendingOf, meaningRevisionOf, meaningSignature, subscribeMeaning } from "@/entities/query/lib/semanticMeaning";
import {
  influenceBySink,
  mergeSemanticProjectMatches,
  type SemanticProjectMatchInput,
} from "@/entities/query/lib/semanticQueryResults";
import {
  executeSemanticSearch,
  sourceSupportsSemanticSearch,
} from "@/entities/query/lib/semanticSearchDispatch";
import { VECTOR_HOST } from "@/entities/query/lib/wikidataVectorClient";
import type { SourceTarget } from "@/entities/query/model/connector";
import {
  readSemanticQueryParams,
  type SemanticQueryDescriptor,
  type SemanticQueryParams,
} from "@/entities/query/model/semanticQuery";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useSinkStalenessStore } from "@/features/scene/query-explorer/sinkStalenessStore";
import * as backoffGate from "@/shared/api/backoffGate";
import { sinkEmbeddingsQueryKey } from "@/shared/api/queryKeys";

type SemanticSceneRefreshMode = "auto" | "manual";

const SEMANTIC_DESCRIPTOR_DEBOUNCE_MS = 500;

/** Ticks (debounced) on node add/drop so the sink fetch below doesn't cache an empty match set while the scene is still populating; ignores attribute updates to avoid a refetch loop. */
const useSceneNodeRevision = ({
  debounceMs = 300,
  enabled,
  mode,
  sinkCount,
  resetKey,
}: {
  debounceMs?: number;
  enabled: boolean;
  mode: SemanticSceneRefreshMode;
  sinkCount: number;
  resetKey: string;
}) => {
  const [revision, setRevision] = useState(0);
  const timerRef = useRef<number | null>(null);
  const pendingNodeCountRef = useRef(0);
  const settledEpoch = useSinkStalenessStore((state) => state.settledEpoch);
  const seenEpochRef = useRef(settledEpoch);

  const flushPendingNodes = () => {
    pendingNodeCountRef.current = 0;
    useSinkStalenessStore.getState().clear();
    setRevision((r) => r + 1);
  };

  const bump = () => {
    if (!enabled) return;
    // A Dataset is being read again: its nodes come and go, which no sink has missed (see `absorb`).
    if (useSinkStalenessStore.getState().absorbing > 0) return;
    pendingNodeCountRef.current += 1;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (mode === "auto") {
        pendingNodeCountRef.current = 0;
        setRevision((r) => r + 1);
        return;
      }

      const pendingNodeCount = pendingNodeCountRef.current;
      if (pendingNodeCount <= 0 || sinkCount <= 0) return;
      // Mirror the pending count into the staleness store (projected as a
      // queued sink-score job) instead of raising a toast.
      useSinkStalenessStore.getState().setPending(pendingNodeCount, flushPendingNodes);
    }, debounceMs);
  };

  useGraphEvents({
    nodeAdded: bump,
    nodeDropped: bump,
  });

  // A Dataset was read again: the sinks score the Scene as it is now, with no click. What was waiting
  // before the re-read stays counted, and the re-read's own churn never was (`bump` skips it).
  useEffect(() => {
    if (seenEpochRef.current === settledEpoch) return;
    seenEpochRef.current = settledEpoch;
    setRevision((r) => r + 1);
  }, [settledEpoch]);

  useEffect(() => {
    if (mode !== "manual") return;
    pendingNodeCountRef.current = 0;
    useSinkStalenessStore.getState().clear();
  }, [enabled, mode, resetKey, sinkCount]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      useSinkStalenessStore.getState().clear();
    },
    []
  );

  return revision;
};

const useDebouncedValue = <T,>(value: T, delayMs: number): T => {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
};

/** Scores one job against a stored note vector, a Wikidata entity, or embedded text. */
export const runSemanticJob = async (
  job: {
    params: Pick<SemanticQueryParams, "queryText" | "limit" | "anchorNodeId" | "noteGroups">;
    source: { sourceId: string; connectorId?: SourceTarget["connectorId"] };
    candidateIds: string[];
  },
  signal: AbortSignal
): Promise<{ matches: { nodeId: string; score: number }[] } | null> => {
  if (job.params.anchorNodeId) {
    const anchor = parseImportedSceneId(job.params.anchorNodeId);
    if (anchor) {
      signal.throwIfAborted();
      const dataset = anchor.datasetId === job.source.sourceId
        ? getImportedDataset(anchor.datasetId)
        : undefined;
      if (dataset && job.params.noteGroups) {
        return { matches: scoreByNoteGroup(dataset, job.params.anchorNodeId, job.params.noteGroups, job.candidateIds) };
      }
      return {
        matches: dataset
          ? scoreByStoredAnchor(dataset, job.params.anchorNodeId, job.candidateIds, job.params.limit)
          : [],
      };
    }
    return scoreAnchorSimilarity({
      anchorNodeId: job.params.anchorNodeId,
      candidateNodeIds: job.candidateIds,
      signal,
    });
  }
  return executeSemanticSearch(
    job.source.sourceId,
    {
      queryText: job.params.queryText,
      limit: job.params.limit,
      nodeIds: job.candidateIds,
      signal,
    },
    job.source.connectorId
  );
};

/** Tracks whether the vector host has an active {@link backoffGate} cooldown, so `useQueries` can disable a text sink instead of fetching and throwing; self-schedules a tick to re-open at expiry. */
const useVectorHostReady = (): boolean => {
  const cooldownUntil = useSyncExternalStore(
    backoffGate.subscribe,
    () => backoffGate.getState(VECTOR_HOST)?.untilTs ?? 0
  );

  const [, forceExpiryTick] = useState(0);
  useEffect(() => {
    if (cooldownUntil <= 0) return;
    const remaining = cooldownUntil - Date.now();
    if (remaining <= 0) {
      forceExpiryTick((t) => t + 1);
      return;
    }
    const timer = window.setTimeout(() => forceExpiryTick((t) => t + 1), remaining);
    return () => window.clearTimeout(timer);
  }, [cooldownUntil]);

  return backoffGate.getState(VECTOR_HOST) === null;
};

/**
 * Keeps the matches each search last scored, and forgets the searches no job runs any more (so removing
 * every sink empties it). Exported so that is testable without the `useQueries` shell.
 */
export const rememberLastMatches = (
  kept: Map<string, { nodeId: string; score: number }[]>,
  jobs: readonly { searchKey: string; matches: { nodeId: string; score: number }[] | undefined }[]
): void => {
  for (const job of jobs) if (job.matches) kept.set(job.searchKey, job.matches);
  const live = new Set(jobs.map((job) => job.searchKey));
  for (const key of [...kept.keys()]) if (!live.has(key)) kept.delete(key);
};

export const useSemanticQueryRuntime = ({
  descriptors,
  enabled = true,
  sceneRefreshMode = "auto",
}: {
  descriptors: SemanticQueryDescriptor[];
  enabled?: boolean;
  sceneRefreshMode?: SemanticSceneRefreshMode;
}) => {
  const brain = useGraphStore((state) => state.brain);
  const attachedSources = useSceneDataSourceStore((state) => state.attachedSources);
  const entries = useSemanticQueryResultStore((state) => state.entries);

  // Text sinks fetch the vector host; gate them off during an active cooldown.
  const vectorHostReady = useVectorHostReady();

  // Which sources can score depends on whether each stores meaning, which the connectors know and the
  // attached sources do not: a vault's vectors arrive after it is attached. Follow them.
  const meaning = useSyncExternalStore(subscribeMeaning, meaningSignature);

  const attached = useMemo(() => {
    void meaning;
    return Array.from(attachedSources.values()).map((source) => ({
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      connectorId: source.connectorId,
      graphData: source.graphData,
      meaningRevision: meaningRevisionOf(source),
    }));
  }, [attachedSources, meaning]);

  // Only fan out to sources whose connector can score (the "semantic" capability). Sources without it
  // are skipped, with no false "unavailable".
  const sources = useMemo(
    () => attached.filter((source) => sourceSupportsSemanticSearch(source.sourceId, source.connectorId)),
    [attached]
  );

  // Sources that would score but whose meaning is still being made: named, so a sink with nothing else
  // to score says it waits for them.
  const waitingSources = useMemo(
    () =>
      attached.filter(
        (source) => !sourceSupportsSemanticSearch(source.sourceId, source.connectorId) && meaningPendingOf(source)
      ),
    [attached]
  );

  const semanticDescriptors = useMemo(
    () =>
      descriptors
        .map((descriptor) => ({
          descriptor,
          params: readSemanticQueryParams(descriptor),
        }))
        .filter((item): item is typeof item & { params: NonNullable<typeof item.params> } =>
          Boolean(item.params)
        )
        .map(({ descriptor, params }) => ({
          descriptor,
          params,
          anchorDatasetId: parseImportedSceneId(params.anchorNodeId ?? "")?.datasetId,
        })),
    [descriptors]
  );

  const debouncedSemanticDescriptors = useDebouncedValue(
    semanticDescriptors,
    SEMANTIC_DESCRIPTOR_DEBOUNCE_MS
  );

  const descriptorRefreshKey = useMemo(
    () =>
      debouncedSemanticDescriptors
        .map(
          ({ descriptor, params }) =>
            `${descriptor.id}:${params.queryText}:${params.limit}`
        )
        .join("|"),
    [debouncedSemanticDescriptors]
  );

  useEffect(() => {
    const store = useSemanticQueryResultStore.getState();
    for (const { descriptor } of debouncedSemanticDescriptors) {
      store.upsertDescriptor(descriptor);
    }
  }, [debouncedSemanticDescriptors]);

  const sceneRevision = useSceneNodeRevision({
    enabled,
    mode: sceneRefreshMode,
    sinkCount: debouncedSemanticDescriptors.filter(
      ({ params }) => params.mode === "sink"
    ).length,
    resetKey: descriptorRefreshKey,
  });

  // In-scene node ids owned by each source: the candidate scope for client-fetch
  // connectors (server-corpus connectors ignore it). Recomputes as the graph populates.
  const candidateIdsBySource = useMemo(() => {
    void sceneRevision;
    void descriptorRefreshKey;
    const map = new Map<string, string[]>();
    for (const source of sources) {
      const ids: string[] = [];
      const prefix = `${source.sourceId}:`;
      brain.graph.forEachNode((id) => {
        if (id.startsWith(prefix)) ids.push(id);
      });
      map.set(source.sourceId, ids);
    }
    return map;
  }, [sources, sceneRevision, descriptorRefreshKey, brain]);

  const jobs = useMemo(
    () =>
      debouncedSemanticDescriptors.flatMap(({ descriptor, params, anchorDatasetId }) =>
        sources.flatMap((source) => {
          if (anchorDatasetId && anchorDatasetId !== source.sourceId) return [];
          const candidateIds = candidateIdsBySource.get(source.sourceId) ?? [];
          return [{
            descriptor,
            params,
            source,
            candidateIds,
            // Fold the candidate scope into the fetch identity so scene-population
            // changes never share a stale cache entry.
            scopeSig: candidateIds.slice().sort().join("|"),
            // One search of one sink on one source, whatever its scope and meaning: what a re-score keeps.
            searchKey: JSON.stringify([source.sourceId, descriptor.id, params.queryText, params.limit]),
          }];
        })
      ),
    [debouncedSemanticDescriptors, sources, candidateIdsBySource]
  );

  const queryResults = useQueries({
    queries: jobs.map((job) => ({
      queryKey: [
        ...sinkEmbeddingsQueryKey(
          job.source.sourceId,
          job.descriptor.id,
          job.params.queryText,
          String(job.params.limit)
        ),
        {
          connectorId: job.source.connectorId,
          nodeIds: job.scopeSig,
          // Vectors that arrive, or are made whole, score again over the same nodes.
          meaning: job.source.meaningRevision,
          // Other groups give the same sink other notes.
          noteGroups: job.params.noteGroups,
        },
      ],
      queryFn: ({ signal }: { signal: AbortSignal }) => runSemanticJob(job, signal),
      enabled:
        enabled &&
        Boolean(job.source.sourceId) &&
        // Anchor sinks can score from stored vectors, even when their label is short
        // or the text search host is in cooldown.
        (Boolean(job.params.anchorNodeId) ||
          (job.params.queryText.length >= 3 && vectorHostReady)),
      staleTime: 60_000,
      retry: 1,
    })),
  });

  // The matches each search last scored. A re-score over new vectors or a new scope is a new query key
  // with no data yet (`useQueries` keeps nothing across keys), and must not blank the sink's rows, or
  // the physics jolts between two scores of one search: the rows it had stand until the new ones come.
  const lastMatchesRef = useRef(new Map<string, { nodeId: string; score: number }[]>());

  const queryResultsKey = queryResults
    .map((result) => `${result.status}:${result.dataUpdatedAt}`)
    .join("|");

  useEffect(() => {
    // Before the loop, so removing the last sink (no descriptor left to loop over) clears it too.
    const lastMatches = lastMatchesRef.current;
    rememberLastMatches(
      lastMatches,
      jobs.map((job, index) => ({ searchKey: job.searchKey, matches: queryResults[index]?.data?.matches }))
    );
    const store = useSemanticQueryResultStore.getState();
    for (const { descriptor, params, anchorDatasetId } of debouncedSemanticDescriptors) {
      const projectInputs = jobs
        .map((job, index) => ({ job, result: queryResults[index] }))
        .filter(({ job }) => job.descriptor.id === descriptor.id)
        .map(({ job, result }) => {
          const status = result?.isError
            ? "error"
            : result?.isFetching
              ? "fetching"
              : result?.data
                ? "ready"
                : "idle";
          return {
            sourceId: job.source.sourceId,
            sourceName: job.source.sourceName,
            graphData: job.source.graphData,
            matches: result?.data?.matches ?? lastMatches.get(job.searchKey) ?? [],
            status,
            error: result?.isError
              ? result.error instanceof Error
                ? result.error.message
                : "Semantic search failed"
              : undefined,
            errorName:
              result?.isError && result.error instanceof Error
                ? result.error.name
                : undefined,
          } as const;
        });
      // A source can not score yet, its meaning is on its way: say so, rather than a bare "scored 0".
      // It stands beside the sources that do score (Wikidata is always attached and always scores), and
      // rows another source scored outrank it (`deriveSinkResultDisplay`). The sink scores this source
      // on its own when the meaning arrives (the sources and the keys follow it).
      const waitingInputs: SemanticProjectMatchInput[] = waitingSources
        .filter((source) => !anchorDatasetId || anchorDatasetId === source.sourceId)
        .map((source) => ({
          sourceId: source.sourceId,
          sourceName: source.sourceName,
          graphData: source.graphData,
          matches: [],
          status: "waiting",
        }));
      const { rows, statuses } = mergeSemanticProjectMatches({
        queryId: descriptor.id,
        threshold01: params.threshold01,
        projects: [...projectInputs, ...waitingInputs],
        scene: {
          hasNode: (nodeId) => brain.graph.hasNode(nodeId),
          getNodeAttributes: (nodeId) =>
            brain.graph.hasNode(nodeId)
              ? brain.graph.getNodeAttributes(nodeId)
              : undefined,
        },
      });
      store.setRows(descriptor.id, rows, statuses);
    }
    // brain.version is deliberately not a dependency: setRows triggers derivation, which
    // bumps brain.version, which would self-trigger an infinite loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `brain.version` would make this effect start itself again without end
  }, [brain, jobs, waitingSources, debouncedSemanticDescriptors, queryResultsKey]);

  const errorBySinkId = useMemo(() => {
    const errors = new Map<string, string>();
    for (const entry of Object.values(entries)) {
      const params = readSemanticQueryParams(entry.descriptor);
      if (params?.mode !== "sink") continue;
      const errored = entry.statuses.find((status) => status.status === "error");
      if (errored) errors.set(params.sinkId ?? entry.descriptor.id, errored.error ?? "Embedding service unavailable");
    }
    return errors;
  }, [entries]);

  return {
    entries,
    influenceBySink: influenceBySink(entries),
    errorBySinkId,
  };
};
