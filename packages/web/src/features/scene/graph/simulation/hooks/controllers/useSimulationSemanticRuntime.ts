import { useEffect, useMemo } from "react";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryMapById } from "@/entities/query/lib/queryHelpers";
import { signedInfluenceBySink } from "@/entities/query/lib/semanticQueryResults";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { isSinkProducer } from "@/entities/query/model/queryProducerGuards";
import {
  DEFAULT_SINK_THRESHOLD01,
  readDatasetAnchorSinkId,
  semanticQueryDescriptor,
} from "@/entities/query/model/semanticQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSemanticQueryResultStore } from "@/entities/query/store/semanticQueryResultStore";
import { resolveProducerTargets } from "@/features/scene/derivation/resolveProducerTargets";
import {
  useSinkErrorStore,
  type SinkErrorInfo,
} from "@/features/scene/graph/simulation/state";
import { useSemanticQueryRuntime } from "@/features/scene/query-explorer/useSemanticQueryRuntime";
import { useSimulationConfigStore } from "@/shared/store";

type BrainInstance = GraphologyBrain;
const SEMANTIC_INFLUENCE_WARM_REASON = "semantic-sink-influence";
const SEMANTIC_INFLUENCE_WARM_MS = 1800;

const hasPositiveInfluence = (
  sinkInfluence: ReadonlyMap<string, ReadonlyMap<string, number>>,
) => {
  for (const nodeMap of sinkInfluence.values()) {
    for (const value of nodeMap.values()) {
      if (value > 0) return true;
    }
  }
  return false;
};

export const useSimulationSemanticRuntime = ({
  brain,
}: {
  brain: BrainInstance;
}) => {
  const semanticEnabled = useSimulationConfigStore((s) => {
    const semanticSpec = s.forceSpecs.find((spec) => spec.id === "semanticSinks");
    return semanticSpec?.enabled === true;
  });

  const queries = useNamedQueryStore((s) => s.queries);
  const semanticEntries = useSemanticQueryResultStore((state) => state.entries);

  const activeAttractBindings = useMemo(() => {
    const queryMap = queryMapById(queries);
    const traversalBindings = selectActionBindings(queries);
    return traversalBindings.filter(
      (b) => b.action === "attract" && b.enabled !== false && queryMap.has(b.queryId)
    );
  }, [queries]);

  const sinkDescriptors = useMemo(() => {
    if (!semanticEnabled) return [];
    const queryMap = queryMapById(queries);
    // Score every in-scene node (not a fixed 500) so the signed map has full
    // coverage; the rim can only be a truthful threshold isoline if every node
    // has a score. Floor at 500 for small scenes.
    const sceneNodeCount = Object.values(
      brain.getCounts?.().nodeCountsByKind ?? {}
    ).reduce((total, n) => total + n, 0);
    const limit = Math.max(500, sceneNodeCount);
    return activeAttractBindings
      .map((b) => {
        const q = queryMap.get(b.queryId);
        if (!q || !isSinkProducer(q.producer)) return null;
        // Scored from its note by `useSemanticQueryDescriptors`. Its text is only the note's title: a
        // search for that would pull notes that are not the sink's.
        if (readDatasetAnchorSinkId(q.id)) return null;
        const queryText = q.producer.text.trim();
        if (queryText.length < 3) return null;
        const { threshold01 } = q.producer;
        return semanticQueryDescriptor(`semantic:sink:${q.id}`, {
          queryText,
          threshold01: Number.isFinite(threshold01) ? threshold01 : DEFAULT_SINK_THRESHOLD01,
          limit,
          scope: "attached-scene",
          mode: "sink",
          sinkId: q.id,
        });
      })
      .filter((d): d is NonNullable<typeof d> => d !== null);
  }, [semanticEnabled, activeAttractBindings, queries, brain]);

  const semanticInfluenceBySink = useMemo(() => {
    if (!semanticEnabled) return new Map<string, Map<string, number>>();

    // Physics reads the signed map (captured positive, rejected negative); the
    // algebra and chip counts keep reading the positive-only influenceBySink elsewhere.
    const baseInfluence = signedInfluenceBySink(semanticEntries);
    const result = new Map<string, Map<string, number>>();
    const queryMap = queryMapById(queries);

    for (const b of activeAttractBindings) {
      const q = queryMap.get(b.queryId);
      if (!q) continue;

      if (isSinkProducer(q.producer)) {
        // influenceBySink keys the map by the descriptor's `sinkId` (= q.id), not
        // the descriptor id `semantic:sink:<id>`.
        const influence = baseInfluence.get(q.id);
        if (influence) {
          result.set(b.queryId, influence);
        }
      } else {
        // Resolve the attract target node-set through the one producer seam
        // derivation uses, instead of a direct `queryResultNodeIds` read.
        const nodeIds = resolveProducerTargets(brain, q)?.nodes;
        if (nodeIds && nodeIds.size > 0) {
          const influence = new Map<string, number>();
          for (const nodeId of nodeIds) {
            influence.set(nodeId, 1.0);
          }
          result.set(b.queryId, influence);
        }
      }
    }
    return result;
  }, [semanticEnabled, semanticEntries, activeAttractBindings, queries, brain]);

  const errorBySinkId = useMemo(() => {
    const errors = new Map<string, SinkErrorInfo>();
    for (const descriptor of sinkDescriptors) {
      const entry = semanticEntries[descriptor.id];
      const errored = entry?.statuses.find((status) => status.status === "error");
      if (errored) {
        errors.set(String(descriptor.params.sinkId ?? descriptor.id), {
          message: errored.error ?? "Embedding service unavailable",
          errorName: errored.errorName,
        });
      }
    }
    return errors;
  }, [semanticEntries, sinkDescriptors]);

  const setErrors = useSinkErrorStore((state) => state.setErrors);

  useSemanticQueryRuntime({
    descriptors: sinkDescriptors,
    enabled: semanticEnabled,
    sceneRefreshMode: "manual",
  });

  useEffect(() => {
    setErrors(errorBySinkId);
  }, [errorBySinkId, setErrors]);

  useEffect(() => {
    const config = useSimulationConfigStore.getState();
    if (semanticEnabled && hasPositiveInfluence(semanticInfluenceBySink)) {
      // Keep-alive only: the sink force self-powers via its own alphaScale floor. Raising
      // global alpha here would reheat the whole scene and let repulsion fight the pull.
      config.warmSimulation(SEMANTIC_INFLUENCE_WARM_REASON, {
        alpha: 0,
        alphaTarget: 0,
      });
      const timer = window.setTimeout(() => {
        useSimulationConfigStore
          .getState()
          .coolSimulation(SEMANTIC_INFLUENCE_WARM_REASON);
      }, SEMANTIC_INFLUENCE_WARM_MS);
      return () => {
        window.clearTimeout(timer);
        useSimulationConfigStore
          .getState()
          .coolSimulation(SEMANTIC_INFLUENCE_WARM_REASON);
      };
    }
    config.coolSimulation(SEMANTIC_INFLUENCE_WARM_REASON);
    return undefined;
  }, [semanticEnabled, semanticInfluenceBySink]);

  return {
    semanticEnabled,
    semanticInfluenceBySink,
  };
};
