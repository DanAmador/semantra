/**
 * Turns per-sink positive-member node sets (`influenceBySink` > 0) into the
 * `matchedVectors` shape `sinkOverlapMatrix` consumes, resolving each member to its
 * embedding via an injected getter and skipping members with no vector. Kept pure for testability.
 */

export interface SinkOverlapInput {
  sinkId: string;
  matchedVectors: Float32Array[];
}

/**
 * @param influence per-sink node→influence map (positive = captured member).
 * @param getVector nodeId → embedding, or undefined when unknown.
 * Empty member sets are kept; `sinkOverlapMatrix` drops them (no resolvable centroid) by design.
 */
export const assembleSinkOverlapInputs = (
  influence: ReadonlyMap<string, ReadonlyMap<string, number>>,
  getVector: (nodeId: string) => Float32Array | undefined
): SinkOverlapInput[] => {
  const inputs: SinkOverlapInput[] = [];
  for (const [sinkId, nodeMap] of influence) {
    const matchedVectors: Float32Array[] = [];
    for (const [nodeId, value] of nodeMap) {
      if (value <= 0) continue; // positive members only — rejections are not members
      const vec = getVector(nodeId);
      if (vec) matchedVectors.push(vec);
    }
    inputs.push({ sinkId, matchedVectors });
  }
  return inputs;
};
