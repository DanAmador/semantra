import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { funnelCommit } from "@/entities/query/lib/commitFunnel";
import { payloadEdgeKeys, queryResultNodeIds, withEdgeKeys } from "@/entities/query/lib/queryResultRegistry";
import { registerProducerResult } from "@/entities/query/lib/queryResultRegistryStore";
import { executeRemoteQuery } from "@/entities/query/lib/remoteQueryExecutor";
import { connectorRegistry } from "@/entities/query/model/connector";
import {
  resultIdForNamedQuery,
  type NamedQuery,
} from "@/entities/query/model/namedQuery";
import { isNoteGroupsQuery } from "@/entities/query/model/noteGroups";
import type { RemoteQueryResult } from "@/entities/query/model/remoteQuery";
import {
  recomputeCompoundCount,
  useNamedQueryStore,
} from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { resolveProducerTargets } from "@/features/scene/derivation/resolveProducerTargets";
import { placeNoteGroupSinks } from "@/features/scene/query-explorer/noteGroupSinks";
import { errorMessage } from "@/shared/lib/errors";

export interface RunNamedQueryDeps {
  /** The brain a pipeline producer resolves its Source/effectors against. */
  brain: GraphologyBrain;
  /** Fallback project id for legacy callers; remote producers carry sourceId. */
  sourceId: string;
  /** Cancellation signal threaded into the connector fetch and inherited by every compound child. */
  signal?: AbortSignal;
}

export interface RunNamedQueryResult {
  resultId: string;
  count: number;
  /** A remote run's payload as the source answered it (a path's route nodes, in route order). */
  payload?: RemoteQueryResult["payload"];
}

/**
 * Runs a NamedQuery and registers its result under `resultIdForNamedQuery(nq)` so
 * `byQueryResult(...)` refs resolve. Pipeline producers resolve synchronously against
 * the brain; remote producers execute a connector plan and materialize its payload.
 */

const DEFAULT_COMPOUND_CONCURRENCY = 2;

/** Bounded worker-pool fan-out: runs `run` over `items` with at most `concurrency` in flight. */
export const runWithConcurrency = async <T>(
  items: readonly T[],
  concurrency: number,
  run: (item: T, index: number) => Promise<void>
): Promise<void> => {
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, concurrency), items.length) },
    async () => {
      while (cursor < items.length) {
        const index = cursor;
        cursor += 1;
        await run(items[index]!, index);
      }
    }
  );
  await Promise.all(workers);
};

const throwIfAborted = (signal: AbortSignal | undefined): void => {
  if (signal?.aborted) throw new DOMException("The query was cancelled.", "AbortError");
};

/**
 * Restore queries fetch in parallel but brain commits must apply serially; that
 * funnel lives inside {@link materializeStructuralResults}, not here.
 */
export const runNamedQuery = async (
  nq: NamedQuery,
  deps: RunNamedQueryDeps
): Promise<RunNamedQueryResult> => {
  const resultId = resultIdForNamedQuery(nq);
  const producer = nq.producer;

  if (producer.kind === "pipeline") {
    // Pipeline producers always resolve; the null arm is for compound/future kinds.
    const resolved = resolveProducerTargets(deps.brain, nq);
    const ids = [...(resolved?.nodes ?? [])];
    // Its links too (#234): a path's route, an edge pattern's matches.
    registerProducerResult(
      { kind: "pipeline", resultId, nodeIds: new Set(ids), ...withEdgeKeys(new Set(resolved?.edges ?? [])) },
      { producerKind: "pipeline" }
    );
    return { resultId, count: ids.length };
  }

  if (producer.kind === "compound") {
    if (producer.op !== "union") {
      throw new Error(`Unsupported compound query op: ${producer.op}`);
    }

    const store = useNamedQueryStore.getState();
    const successes: RunNamedQueryResult[] = [];
    const failures: string[] = [];
    const concurrency = producer.concurrency ?? DEFAULT_COMPOUND_CONCURRENCY;

    // Mark parent running+enabled up front so recomputeCompoundCount has a prior
    // enabled state to preserve when it flips to "done".
    store.setStatus(nq.handle, { state: "running", enabled: true });

    await runWithConcurrency(producer.children, concurrency, async (child) => {
      // Once cancelled, don't start further children; in-flight ones reject via their own signal.
      if (deps.signal?.aborted) return;
      store.setStatus(child.handle, { state: "running", enabled: true });
      try {
        const childResult = await runNamedQuery(child, deps);
        successes.push(childResult);
        // Compound children aren't in namedQueryStore.queries, so the materialize seam
        // can't flip them to "done" itself; without this they'd stay "running" forever.
        const fresh = useNamedQueryStore.getState();
        fresh.setStatus(child.handle, {
          ...fresh.status[child.handle],
          state: "done",
          enabled: true,
        });
      } catch (error) {
        const message =
          errorMessage(error, "Compound child query failed");
        failures.push(`${child.label ?? child.handle}: ${message}`);
        store.setStatus(child.handle, {
          state: "error",
          error: message,
          enabled: false,
        });
      }
    });

    if (successes.length === 0) {
      throw new Error(failures[0] ?? "Compound query produced no results.");
    }

    // recomputeCompoundCount is the single union+count derivation for compounds,
    // re-deriving from each child's registered result set; restore/respawn uses the same helper.
    const count = recomputeCompoundCount(nq) ?? 0;
    return { resultId, count };
  }

  if (producer.kind === "sink" || producer.kind === "grouping") {
    // Sinks have no source for this evaluator to run; useSemanticQueryRuntime owns sink
    // execution, so report whatever it has already registered instead of throwing.
    // A Grouping fetches nothing either: it sorts nodes already in the scene, and its
    // membership is derived on read (features/scene/derivation/groupings).
    return { resultId, count: queryResultNodeIds(resultId).size };
  }

  if (isNoteGroupsQuery(nq)) {
    // Before the first await, so what asked for the groups and the sinks it got are one undo step.
    const count = placeNoteGroupSinks(nq);
    useNamedQueryStore.getState().setStatus(nq.handle, { state: "done", count, enabled: true });
    return { resultId, count };
  }
  if (producer.kind !== "remote") throw new Error(`Unsupported query kind: ${producer.kind}`);

  const result = await executeRemoteQuery({ id: nq.id, plan: producer.plan }, { signal: deps.signal });
  // Fetches race but commits must not: without this funnel, concurrent remote-query
  // ingestion can trip assertTopologyVersionSynced during projection reconcile.
  await funnelCommit(async () => {
    // A cancelled run commits nothing, however late its turn at the funnel comes (a connector that
    // ignores the signal still fetches to the end; what it fetched is dropped here).
    throwIfAborted(deps.signal);
    await useSceneDataSourceStore.getState().spawnSubgraph(
      producer.plan.sourceId,
      nq.id,
      result.payload
    );
    connectorRegistry.get(producer.plan.connectorId)?.onMaterialize?.(result);
  });
  const nodeIds = new Set([...result.inSceneIds, ...result.materializableIds]);
  registerProducerResult(
    { kind: "pipeline", resultId, nodeIds, ...withEdgeKeys(payloadEdgeKeys([result.payload])) },
    { producerKind: "remote" }
  );
  useNamedQueryStore.getState().setStatus(nq.handle, {
    state: "done",
    count: nodeIds.size,
    answer: result.answer,
    enabled: true,
    // The cached payload is the respawn source: re-enabling re-ingests materializations
    // instead of re-fetching. Only record a claim when something was actually spawned.
    materializations: result.materializableIds.size > 0
      ? [{ sourceId: producer.plan.sourceId, payload: result.payload }]
      : [],
  });
  return { resultId, count: nodeIds.size, payload: result.payload };
};
