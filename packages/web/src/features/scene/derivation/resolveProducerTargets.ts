import type { ResolvedTargets } from "./pipelineResolver";
import { evaluatePipelineCached } from "./pipelineResolvers";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { queryResultNodeIds } from "@/entities/query/lib/queryResultRegistry";
import { resultIdForNamedQuery } from "@/entities/query/model/namedQuery";
import type { Query } from "@/entities/query/model/unifiedQuery";

/**
 * The read-time seam between a query's producer and its node/edge set:
 * pipelines are walked live via `evaluatePipelineCached`; remote/sink/compound
 * producers read their registry record (node-only, sink feeds attract forces).
 */
export const resolveProducerTargets = (
  brain: GraphologyBrain,
  query: Query
): ResolvedTargets | null => {
  const producer = query.producer;
  if (producer.kind === "pipeline") {
    return evaluatePipelineCached(brain, producer.source, producer.effectors);
  }
  if (
    producer.kind === "remote" ||
    producer.kind === "sink" ||
    producer.kind === "compound"
  ) {
    return {
      nodes: new Set(queryResultNodeIds(resultIdForNamedQuery(query))),
      edges: new Set<string>(),
    };
  }
  return null;
};
