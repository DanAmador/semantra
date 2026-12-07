import {
  evaluatePipelineCached,
  type ResolvedTargets,
} from "./pipelineResolvers";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import {
  runNamedQuery,
  type RunNamedQueryResult,
} from "@/entities/query/lib/runNamedQuery";
import { collectQueryRefs } from "@/entities/query/model/collectQueryRefs";
import type { Effector, Source } from "@/entities/query/model/derivedQuery";
import type {
  NamedQuery,
  NamedQueryStatusPatch,
} from "@/entities/query/model/namedQuery";
import { errorMessage } from "@/shared/lib/errors";


export interface EvaluateQueryGraphDeps {
  /** Brain a pipeline/top expression resolves against. */
  brain: GraphologyBrain;
  /** Map a `byQueryResult` id back to the NamedQuery that produces it. */
  lookupByResultId: (resultId: string) => NamedQuery | undefined;
  /** Fallback project id for generator producers. */
  sourceId: string;
  /** Run one query — injectable so tests can mock the async runner. */
  runQuery?: (nq: NamedQuery) => Promise<RunNamedQueryResult>;
  /** Optional live status sink (e.g. `useNamedQueryStore.setStatus`). */
  setStatus?: (handle: string, status: NamedQueryStatusPatch) => void;
}

export interface EvaluateQueryGraphResult {
  targets: ResolvedTargets;
  /** Final run status per referenced query handle (carries the run `state`). */
  perQueryStatus: Record<string, NamedQueryStatusPatch>;
  /** Result ids forming a reference cycle, when one is detected. */
  cycle?: string[];
}

const emptyTargets = (): ResolvedTargets => ({
  nodes: new Set<string>(),
  edges: new Set<string>(),
});

/** Refs a NamedQuery's producer depends on (generators are leaves). */
const producerRefs = (nq: NamedQuery): Set<string> =>
  nq.producer.kind === "pipeline"
    ? collectQueryRefs(nq.producer.source, nq.producer.effectors)
    : new Set<string>();

/**
 * Run-on-demand evaluator for a composed query: detects reference cycles
 * before running anything, runs referenced queries in dependency order, then
 * resolves the top expression once every ref is registered in the registry.
 */
export const evaluateQueryGraph = async (
  topSource: Source,
  effectors: Effector[],
  deps: EvaluateQueryGraphDeps
): Promise<EvaluateQueryGraphResult> => {
  const perQueryStatus: Record<string, NamedQueryStatusPatch> = {};
  const topRefs = collectQueryRefs(topSource, effectors);

  // Dependency walk + cycle detection, before any run.
  const order: { nq: NamedQuery; level: number }[] = [];
  const levelByResultId = new Map<string, number>();
  const done = new Set<string>();
  const onStack = new Set<string>();
  let cycle: string[] | undefined;

  const visit = (resultId: string, path: string[]): void => {
    if (cycle || done.has(resultId)) return;
    if (onStack.has(resultId)) {
      cycle = [...path, resultId];
      return;
    }
    const nq = deps.lookupByResultId(resultId);
    if (!nq) {
      done.add(resultId); // external/leaf result — nothing to run.
      return;
    }
    onStack.add(resultId);
    for (const dep of producerRefs(nq)) {
      visit(dep, [...path, resultId]);
      if (cycle) return;
    }
    onStack.delete(resultId);
    // Dependency level: one past the deepest referenced NamedQuery. Queries that
    // share a level have no dependency between them, so they can run concurrently.
    let level = 0;
    for (const dep of producerRefs(nq)) {
      const depLevel = levelByResultId.get(dep);
      if (depLevel !== undefined) level = Math.max(level, depLevel + 1);
    }
    levelByResultId.set(resultId, level);
    order.push({ nq, level });
    done.add(resultId);
  };

  for (const ref of topRefs) {
    visit(ref, []);
    if (cycle) break;
  }

  if (cycle) {
    for (const resultId of cycle) {
      const nq = deps.lookupByResultId(resultId);
      if (!nq) continue;
      const status: NamedQueryStatusPatch = {
        state: "error",
        error: "Reference cycle detected.",
      };
      perQueryStatus[nq.handle] = status;
      deps.setStatus?.(nq.handle, status);
    }
    return { targets: emptyTargets(), perQueryStatus, cycle };
  }

  // Deps always land in a lower layer than their dependents; queries within a
  // layer are independent and run concurrently, parallelizing network-bound
  // generators (RAG/semantic) that dominate latency.
  const runQuery =
    deps.runQuery ??
    ((nq: NamedQuery) =>
      runNamedQuery(nq, { brain: deps.brain, sourceId: deps.sourceId }));

  const runOne = async (nq: NamedQuery): Promise<void> => {
    deps.setStatus?.(nq.handle, { state: "running" });
    try {
      const { count } = await runQuery(nq);
      const status: NamedQueryStatusPatch = { state: "done", count };
      perQueryStatus[nq.handle] = status;
      deps.setStatus?.(nq.handle, status);
    } catch (error) {
      const message = errorMessage(error, "Query failed.");
      const status: NamedQueryStatusPatch = { state: "error", error: message };
      perQueryStatus[nq.handle] = status;
      deps.setStatus?.(nq.handle, status);
    }
  };

  const byLevel = new Map<number, NamedQuery[]>();
  for (const { nq, level } of order) {
    const bucket = byLevel.get(level);
    if (bucket) bucket.push(nq);
    else byLevel.set(level, [nq]);
  }
  for (const level of [...byLevel.keys()].sort((a, b) => a - b)) {
    await Promise.all(byLevel.get(level)!.map(runOne));
  }

  // Resolve the top expression now that refs are registered.
  const targets = evaluatePipelineCached(deps.brain, topSource, effectors);
  return { targets, perQueryStatus };
};
