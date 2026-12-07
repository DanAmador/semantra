import { planExpansionFan, type ExpansionFanItem } from "./expansionFan";

import { dot } from "@/entities/query/lib/embedding/cosine";
import type { ProjectionFrame } from "@/shared/types/simulation";

export type SemanticExpansionChild = ExpansionFanItem & Readonly<{
  vector?: Float32Array;
  parentScore?: number;
}>;

export type SemanticExpansionTarget = Readonly<{
  nodeId: string;
  clusterId: string;
  direction: Readonly<{ x: number; y: number; z: number }>;
  radius01: number;
}>;

const CLUSTER_THRESHOLD = 0.68;

interface Cluster {
  members: SemanticExpansionChild[];
}

const clusterKey = (cluster: Cluster) => cluster.members.map((item) => item.nodeId).sort().join(",");

const averageSimilarity = (left: Cluster, right: Cluster) => {
  const values = left.members.flatMap((a) => right.members.flatMap((b) =>
    a.vector && b.vector ? [dot(a.vector, b.vector)] : [],
  ));
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
};

const clustersFor = (items: readonly SemanticExpansionChild[]): Cluster[] => {
  const vectorClusters = items.filter((item) => item.vector).map((item) => ({ members: [item] }));
  const singletonClusters = items.filter((item) => !item.vector).map((item) => ({ members: [item] }));
  let clusters = vectorClusters;
  while (true) {
    let best: [number, number, number] | null = null;
    for (let left = 0; left < clusters.length; left += 1) for (let right = left + 1; right < clusters.length; right += 1) {
      const score = averageSimilarity(clusters[left]!, clusters[right]!);
      if (!best || score > best[2] || (score === best[2] && `${clusterKey(clusters[left]!)}|${clusterKey(clusters[right]!)}` < `${clusterKey(clusters[best[0]]!)}|${clusterKey(clusters[best[1]]!)}`)) best = [left, right, score];
    }
    if (!best || best[2] < CLUSTER_THRESHOLD) break;
    const [left, right] = best;
    const merged = { members: [...clusters[left]!.members, ...clusters[right]!.members] };
    clusters = clusters.filter((_, index) => index !== left && index !== right);
    clusters.push(merged);
  }
  return [...clusters, ...singletonClusters].sort((left, right) => {
    const score = (cluster: Cluster) => cluster.members.reduce((sum, item) => sum + (item.parentScore ?? item.score ?? 0), 0) / cluster.members.length;
    return score(right) - score(left) || clusterKey(left).localeCompare(clusterKey(right));
  });
};

/** Pure local community planner. Property sectors stay intact; vectors only compact siblings within them. */
export const planSemanticExpansionLayout = ({
  parentId,
  items,
  dimensionality,
  projectionFrame,
}: {
  parentId: string;
  items: readonly SemanticExpansionChild[];
  dimensionality: 2 | 3;
  projectionFrame: ProjectionFrame | null;
}): SemanticExpansionTarget[] => {
  const bySector = new Map<string, SemanticExpansionChild[]>();
  for (const item of items) bySector.set(item.relationshipKey, [...(bySector.get(item.relationshipKey) ?? []), item]);
  const clusterByNodeId = new Map<string, string>();
  const ordered: SemanticExpansionChild[] = [];
  for (const [sector, group] of bySector) {
    clustersFor(group).forEach((cluster, index) => {
      const id = `${sector}:${index}`;
      cluster.members.sort((a, b) => a.nodeId.localeCompare(b.nodeId)).forEach((item) => {
        clusterByNodeId.set(item.nodeId, id);
        ordered.push(item);
      });
    });
  }
  const targets = planExpansionFan({ parentId, items: ordered, dimensionality, projectionFrame });
  const indexInCluster = new Map<string, number>();
  return targets.map((target) => {
    const clusterId = clusterByNodeId.get(target.nodeId) ?? target.nodeId;
    const index = indexInCluster.get(clusterId) ?? 0;
    indexInCluster.set(clusterId, index + 1);
    return { ...target, clusterId, radius01: 0.29 + (index % 4) * 0.04 };
  });
};
