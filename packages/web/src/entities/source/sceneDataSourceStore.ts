import { create } from "zustand";

import {
  scheduleOrphanSweep,
  type OrphanSweepInputs,
} from "./orphanSweep";
import { useSourceBindingStore } from "./sourceBindingStore";
import type { SourceBinding } from "./sourceBindingStore";
import { useSourceRuntimeStore } from "./sourceRuntimeStore";
import type { SourceRuntimeState, SourceStatus } from "./sourceRuntimeStore";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import { connectorUsesClientFetch } from "@/entities/query/lib/connectorRuntime";
import type { ConnectorId } from "@/entities/query/lib/connectors";
import { withoutLooseBridges } from "@/entities/query/lib/importedConnector/datasetGraph";
import { connectorRegistry } from "@/entities/query/model/connector";
import { producerReferencesSource, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { useDevModeStore } from "@/shared/config/devMode";
import { isStaticMode } from "@/shared/config/staticMode";

export interface DataSource {
  sourceId: string;
  sourceName: string;
  connectorId: ConnectorId;
  status: SourceStatus;
  graphData?: RawGraphPayload;
  spawnedKinds: Set<string>;
}

interface SceneDataSourceState {
  attachedSources: Map<string, DataSource>;

  attachSource: (sourceId: string, name: string, connectorId: DataSource["connectorId"]) => void;
  detachSource: (sourceId: string) => void;
  setSourceData: (sourceId: string, data: RawGraphPayload) => void;
  setSourceStatus: (sourceId: string, status: SourceStatus) => void;
  setSourceName: (sourceId: string, name: string) => void;
  spawnSubgraph: (sourceId: string, subgraphId: string, graphData: RawGraphPayload) => Promise<void>;
  /**
   * Batched commit: materializes a whole run's results in ONE pass, N `ingest`s but a
   * single runtime-store commit, so `attachedSources` recomputes once per run instead
   * of once per result. Semantically identical to {@link spawnSubgraph} per spec.
   */
  spawnSubgraphs: (
    specs: Array<{ sourceId: string; subgraphId: string; graphData: RawGraphPayload }>,
  ) => Promise<void>;
  despawnSubgraph: (sourceId: string, subgraphId: string) => void;
  /** Loads a subset of a source's stored graph into the scene without re-fetching;
   * only `nodeIds` (and internal links) are spawned. */
  loadNodesIntoScene: (sourceId: string, store: RawGraphPayload, nodeIds: string[]) => Promise<void>;
  /** Empties one source's graph without detaching it: removes its scene nodes and drops
   * its materialized NamedQueries so a reload doesn't re-fetch it; stays attached. */
  clearSource: (sourceId: string) => void;
  clearAll: () => void;
}

const compoundSourceId = (sourceId: string, kind: string) =>
  `${sourceId}:${kind}`;

/**
 * A payload as it is spawned, whether fresh, cached or kept to respawn: an opened file's bridges (065)
 * land only while their file node is in the brain, checked at the moment of ingest.
 */
const spawnable = (graphData: RawGraphPayload): RawGraphPayload => {
  const { graph } = useGraphStore.getState().brain;
  return withoutLooseBridges(graphData, (nodeId) => graph.hasNode(nodeId));
};

/** Resolves the live sweep inputs at fire time (post-mutation state); `runningHandles`
 * is stored as a `Record<string, true>`, projected here to the `ReadonlySet` the pure
 * sweep expects. */
const resolveOrphanSweepInputs = (): OrphanSweepInputs => {
  const graph = useGraphStore.getState();
  const named = useNamedQueryStore.getState();
  const running = useQueryRunStore.getState().runningHandles;
  return {
    brain: graph.brain,
    queries: named.queries,
    status: named.status,
    sourceIndex: graph.sourceIndex,
    runningHandles: new Set(Object.keys(running)),
  };
};

/**
 * Dev-only orphan-sweep trigger; the static demo build pays zero cost, and a normal dev
 * run only sweeps when devMode is on. `scheduleOrphanSweep` microtask-coalesces a burst
 * of despawn calls into a single trailing sweep.
 */
const maybeScheduleOrphanSweep = (): void => {
  // devMode and isStaticMode are orthogonal flags (AGENTS.md invariant 12).
  if (isStaticMode || !useDevModeStore.getState().devMode) return;
  scheduleOrphanSweep(resolveOrphanSweepInputs, (ids) =>
    console.warn(
      "[orphan-sweep] nodes not attributable to an enabled query:",
      ids,
    ),
  );
};

/**
 * Pure composite projector: bindings are durable attachment metadata, runtimes are
 * ephemeral payload/status/materialization, and remote-producer queries surface a
 * source with no binding yet (implicit activation). Bindings come first, in insertion
 * order, then any query-only source not already present.
 */
export const deriveAttachedSources = (
  bindings: ReadonlyMap<string, SourceBinding>,
  runtimes: ReadonlyMap<string, SourceRuntimeState>,
  queries: readonly NamedQuery[],
): Map<string, DataSource> => {
  const attachedSources = new Map<string, DataSource>();

  // 1. Add explicitly attached sources (backward compatibility / hydration)
  for (const [id, binding] of bindings.entries()) {
    const runtime = runtimes.get(id);
    attachedSources.set(id, {
      sourceId: binding.sourceId,
      sourceName: binding.sourceName,
      connectorId: binding.connectorId,
      status: runtime?.status ?? "loading",
      graphData: runtime?.graphData,
      spawnedKinds: runtime?.spawnedKinds ?? new Set(),
    });
  }

  // 2. Add sources referenced in queries (implicit activation). A query whose connector this
  // build does not register names no source here: it stays saved, never run (#171 Q3).
  for (const q of queries) {
    if (q.producer.kind === "remote") {
      const { sourceId, connectorId, sourceName } = q.producer.plan;
      if (sourceId && !attachedSources.has(sourceId) && connectorRegistry.get(connectorId)) {
        const runtime = runtimes.get(sourceId);
        attachedSources.set(sourceId, {
          sourceId,
          sourceName,
          connectorId,
          status: runtime?.status ?? "loading",
          graphData: runtime?.graphData,
          spawnedKinds: runtime?.spawnedKinds ?? new Set(),
        });
      }
    }
  }

  return attachedSources;
};

/** Value equality for a `spawnedKinds` set — `deriveAttachedSources` mints a
 * fresh empty `Set` per call whenever a record has no runtime yet, so two
 * "no kinds spawned" records are never the same object even when nothing
 * observable changed. */
const spawnedKindsEqual = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const kind of a) {
    if (!b.has(kind)) return false;
  }
  return true;
};

/**
 * Field-level equality for one `DataSource` record, over exactly the fields downstream
 * readers observe (name, connectorId, status, graphData by reference, spawnedKinds by
 * value); sourceId is included too since some readers destructure it off the record.
 */
const dataSourceEqual = (a: DataSource, b: DataSource): boolean =>
  a.sourceId === b.sourceId &&
  a.sourceName === b.sourceName &&
  a.connectorId === b.connectorId &&
  a.status === b.status &&
  a.graphData === b.graphData &&
  spawnedKindsEqual(a.spawnedKinds, b.spawnedKinds);

/**
 * Membership + order + per-record equality between two published maps. Order matters:
 * several consumers iterate `attachedSources.values()` in insertion order.
 */
const attachedSourcesEqual = (
  prev: Map<string, DataSource>,
  next: Map<string, DataSource>,
): boolean => {
  if (prev === next) return true;
  if (prev.size !== next.size) return false;
  const prevIter = prev.entries();
  const nextIter = next.entries();
  for (let i = 0; i < prev.size; i++) {
    const prevEntry = prevIter.next().value as [string, DataSource];
    const nextEntry = nextIter.next().value as [string, DataSource];
    if (prevEntry[0] !== nextEntry[0]) return false;
    if (!dataSourceEqual(prevEntry[1], nextEntry[1])) return false;
  }
  return true;
};

const despawnSourceKind = (sourceId: string, kind: string) => {
  const runtime = useSourceRuntimeStore.getState().sourceRuntimes.get(sourceId);
  if (!runtime?.spawnedKinds.has(kind)) return;

  useGraphStore.getState().removeSource(compoundSourceId(sourceId, kind));

  const ontologyStore = useOntologySchemaStore.getState();
  const graphStore = useGraphStore.getState();
  const counts = graphStore.brain.getCounts().nodeCountsByKind;
  const nodeTagsToRemove: string[] = [];
  ontologyStore.nodeTags.forEach((tag) => {
    if ((counts[tag] ?? 0) === 0) nodeTagsToRemove.push(tag);
  });
  if (nodeTagsToRemove.length > 0) {
    const remaining = Array.from(ontologyStore.nodeTags).filter(
      (t) => !nodeTagsToRemove.includes(t)
    );
    ontologyStore.setNodeTags(remaining);
  }

  useSourceRuntimeStore.getState().despawnKind(sourceId, kind);
};

/**
 * Whether anything still names this source: a binding, or a Query that claims it (a compound's child
 * included, which `attachedSources` does not list). What a detach leaves nothing of.
 */
const isNamed = (sourceId: string): boolean =>
  useSourceBindingStore.getState().attachedSources.has(sourceId) ||
  useNamedQueryStore.getState().queries.some((query) => producerReferencesSource(query.producer, sourceId));

export const useSceneDataSourceStore = create<SceneDataSourceState>((set, get) => {
  // Subscribes to binding/runtime/named-query stores to recompute the composite view;
  // publishes a NEW Map only when contents actually changed, so an unrelated upstream
  // write doesn't wake every memoized `attachedSources` consumer.
  const updateAttachedSources = () => {
    const bindings = useSourceBindingStore.getState().attachedSources;
    const runtimes = useSourceRuntimeStore.getState().sourceRuntimes;
    const queries = useNamedQueryStore.getState().queries;

    const next = deriveAttachedSources(bindings, runtimes, queries);
    const prev = get().attachedSources;
    if (attachedSourcesEqual(prev, next)) return;
    set({ attachedSources: next });
  };

  useSourceBindingStore.subscribe(updateAttachedSources);
  useSourceRuntimeStore.subscribe(updateAttachedSources);
  useNamedQueryStore.subscribe(updateAttachedSources);

  return {
    attachedSources: new Map(),

    attachSource: (sourceId, name, connectorId) => {
      useSourceBindingStore.getState().attachSource(sourceId, name, connectorId);
      useSourceRuntimeStore.getState().initializeRuntime(sourceId);
      // Client-fetch connectors (Wikidata) have no backend graph to read; mark them
      // loaded immediately so the scene doesn't sit on a perpetual loading spinner.
      const resolved = useSourceBindingStore.getState().attachedSources.get(sourceId);
      if (connectorUsesClientFetch(resolved?.connectorId)) {
        useSourceRuntimeStore.getState().setSourceStatus(sourceId, "loaded");
      }
    },

    detachSource: (sourceId) => {
      // No binding check: a source undo brought back is named by its query alone (the derived,
      // implicit one) and still has its nodes to take out (093).
      const runtime = useSourceRuntimeStore.getState().sourceRuntimes.get(sourceId);
      const graphStore = useGraphStore.getState();

      graphStore.removeSource(sourceId);
      if (runtime) {
        for (const kind of runtime.spawnedKinds) {
          graphStore.removeSource(compoundSourceId(sourceId, kind));
        }
        for (const sub of runtime.spawnedSubgraphs) {
          graphStore.removeSource(compoundSourceId(sourceId, sub));
        }
      }

      // Query cleanup is owned entirely by `structuralCommandHandler`'s `detach` case;
      // this store method only tears down scene/runtime state.
      useSourceBindingStore.getState().detachSource(sourceId);
      useSourceRuntimeStore.getState().clearRuntime(sourceId);
      // No manual refresh — both calls above hit subscribed stores synchronously.
      maybeScheduleOrphanSweep();
    },

    setSourceData: (sourceId, data) => {
      useSourceRuntimeStore.getState().setSourceData(sourceId, data);
      // No manual refresh — subscribed store, notified synchronously.
    },

    setSourceStatus: (sourceId, status) => {
      useSourceRuntimeStore.getState().setSourceStatus(sourceId, status);
      // No manual refresh — subscribed store, notified synchronously.
    },

    setSourceName: (sourceId, name) => {
      useSourceBindingStore.getState().setSourceName(sourceId, name);
      // No manual refresh — subscribed store, notified synchronously.
    },

    spawnSubgraph: async (sourceId: string, subgraphId: string, graphData: RawGraphPayload) => {
      const subgraphSourceId = compoundSourceId(sourceId, subgraphId);
      // A run that lands after its source was removed (093) puts nothing back: no nodes, and no
      // runtime record for a source nothing names. Undo brings the Query back before it spawns.
      if (!isNamed(sourceId)) return;
      await useGraphStore.getState().ingest(spawnable(graphData), { sourceId: subgraphSourceId });
      if (!isNamed(sourceId)) {
        useGraphStore.getState().removeSource(subgraphSourceId);
        return;
      }

      // A source whose runtime a detach cleared (undo brings its query back, 093) gets one again,
      // or this spawn is unrecorded and the next detach never finds its nodes.
      useSourceRuntimeStore.getState().initializeRuntime(sourceId);
      useSourceRuntimeStore.getState().spawnSubgraph(sourceId, subgraphId);
      // No manual refresh — subscribed store, notified synchronously.
    },

    spawnSubgraphs: async (specs) => {
      if (specs.length === 0) return;

      // Ingest each result's payload under its own compound source id first; the graph
      // store has no `attachedSources` subscriber, so these never trigger a recompute.
      for (const { sourceId, subgraphId, graphData } of specs) {
        await useGraphStore
          .getState()
          .ingest(spawnable(graphData), { sourceId: compoundSourceId(sourceId, subgraphId) });
      }

      // Then record every spawned subgraph in ONE runtime-store commit, the single write
      // that fires the recompute, so the whole run recomputes exactly once instead of N times.
      useSourceRuntimeStore.setState((state) => {
        const next = new Map(state.sourceRuntimes);
        for (const { sourceId, subgraphId } of specs) {
          const runtime = next.get(sourceId);
          if (!runtime) continue;
          const nextSubgraphs = new Set(runtime.spawnedSubgraphs);
          nextSubgraphs.add(subgraphId);
          next.set(sourceId, { ...runtime, spawnedSubgraphs: nextSubgraphs });
        }
        return { sourceRuntimes: next };
      });
    },

    despawnSubgraph: (sourceId: string, subgraphId: string) => {
      const subgraphSourceId = compoundSourceId(sourceId, subgraphId);
      useGraphStore.getState().removeSource(subgraphSourceId);

      useSourceRuntimeStore.getState().despawnSubgraph(sourceId, subgraphId);
      // No manual refresh — subscribed store, notified synchronously.
      maybeScheduleOrphanSweep();
    },

    loadNodesIntoScene: async (sourceId: string, store: RawGraphPayload, nodeIds: string[]) => {
      const wanted = new Set(nodeIds);
      const nodes = store.nodes.filter((n) => wanted.has(String(n.id)));
      if (nodes.length === 0) return;
      // Include only links whose endpoints are both being loaded, so the spawned
      // subgraph stays internally consistent (no dangling edges).
      const present = new Set(nodes.map((n) => String(n.id)));
      const links = store.links.filter(
        (l) => present.has(String(l.source)) && present.has(String(l.target)),
      );

      // One subgraph per load action; idempotent re-loads overwrite the same id.
      const subgraphId = `load:${nodeIds.slice().sort().join(",")}`;
      await get().spawnSubgraph(sourceId, subgraphId, { nodes, links });
    },

    clearSource: (sourceId: string) => {
      const runtime = useSourceRuntimeStore.getState().sourceRuntimes.get(sourceId);

      // `removeSource` is exact-match per `sourceIndex`, so each compound id (kinds +
      // subgraphs) must be torn down explicitly; snapshot the sets before mutating.
      useGraphStore.getState().removeSource(sourceId);
      if (runtime) {
        for (const kind of Array.from(runtime.spawnedKinds)) {
          despawnSourceKind(sourceId, kind);
        }
        for (const subgraphId of Array.from(runtime.spawnedSubgraphs)) {
          get().despawnSubgraph(sourceId, subgraphId);
        }
      }

      // Drop the source's materialized NamedQueries (every remote plan bound to
      // it) so the cleared graph doesn't re-materialize on reload.
      const namedStore = useNamedQueryStore.getState();
      for (const query of namedStore.queries) {
        if (query.producer.kind === "remote" && query.producer.plan.sourceId === sourceId) {
          namedStore.removeByHandle(query.handle);
        }
      }

      maybeScheduleOrphanSweep();
    },

    clearAll: () => {
      void useGraphStore.getState().ingest({ nodes: [], links: [] }, { replace: true });
      useSourceBindingStore.getState().clearAll();
      useSourceRuntimeStore.getState().clearAll();
      maybeScheduleOrphanSweep();
    },
  };
});

/**
 * The first attached source whose connector fetches its data (Wikidata), the Scene's default
 * target for a command. Session-only sources such as an imported file are skipped.
 */
export const firstFetchedSourceId = (
  attachedSources: ReadonlyMap<string, Pick<DataSource, "sourceId" | "connectorId">>,
): string | null => {
  for (const source of attachedSources.values()) {
    if (connectorRegistry.get(source.connectorId)?.materialization === "client-import") continue;
    return source.sourceId;
  }
  return null;
};

export const useFirstAttachedSourceId = () =>
  useSceneDataSourceStore((s) => firstFetchedSourceId(s.attachedSources));
