import { D3_FORCE_TYPES, FORCE_TYPES } from "./forceTypes";
import type { ForceSpec } from "./types";

export type ForceExecutionTarget =
  | "worker-d3"
  | "worker-buffer"
  | "metadata";

export interface PartitionedForcePlan {
  workerSpecs: ForceSpec[];
  metadataSpecs: ForceSpec[];
  unsupportedSpecs: ForceSpec[];
}

const WORKER_D3_TYPES = new Set<string>([
  ...Object.values(D3_FORCE_TYPES),
  // originAlign is camera-state-aware but receives a snapshot via params, worker-safe.
  FORCE_TYPES.ORIGIN_ALIGN,
  FORCE_TYPES.LOCAL_QUERY_TUGS,
]);
const WORKER_BUFFER_TYPES = new Set<string>([
  FORCE_TYPES.GRAVITY_SINKS,
  FORCE_TYPES.SEMANTIC_SHELL_FIELD,
]);
// planeConstraint is classified metadata so it is not posted to the worker as a
// force layer: the worker flattens via the frame-uniform projection post-pass
// in its tick, not via a registered force.
const METADATA_TYPES = new Set<string>([
  FORCE_TYPES.CLUSTER_META,
  FORCE_TYPES.PLANE_CONSTRAINT,
]);

export const getForceExecutionTarget = (
  type: string,
): ForceExecutionTarget | "unsupported" => {
  if (WORKER_D3_TYPES.has(type)) return "worker-d3";
  if (WORKER_BUFFER_TYPES.has(type)) return "worker-buffer";
  if (METADATA_TYPES.has(type)) return "metadata";
  return "unsupported";
};

export const partitionForcePlan = (
  specs: readonly ForceSpec[],
): PartitionedForcePlan => {
  const partitioned: PartitionedForcePlan = {
    workerSpecs: [],
    metadataSpecs: [],
    unsupportedSpecs: [],
  };

  specs.forEach((spec) => {
    const target = getForceExecutionTarget(spec.type);
    if (target === "worker-d3" || target === "worker-buffer") {
      partitioned.workerSpecs.push(spec);
    } else if (target === "metadata") {
      partitioned.metadataSpecs.push(spec);
    } else {
      partitioned.unsupportedSpecs.push(spec);
    }
  });

  return partitioned;
};
