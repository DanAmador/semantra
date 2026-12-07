import { describe, expect, it } from "vitest";

import { FORCE_TYPES } from "./forceTypes";
import { getForceExecutionTarget, partitionForcePlan } from "./partitionForcePlan";
import type { ForceSpec } from "./types";

const spec = (id: string, type: string): ForceSpec =>
  ({ id, type, enabled: true, params: {} }) as ForceSpec;

describe("partitionForcePlan", () => {
  it("classifies d3 forces for worker d3 execution", () => {
    expect(getForceExecutionTarget(FORCE_TYPES.LINK)).toBe("worker-d3");
    expect(getForceExecutionTarget(FORCE_TYPES.CHARGE)).toBe("worker-d3");
    expect(getForceExecutionTarget(FORCE_TYPES.COLLIDE)).toBe("worker-d3");
    expect(getForceExecutionTarget(FORCE_TYPES.LOCAL_QUERY_TUGS)).toBe("worker-d3");
  });

  it("classifies custom compute candidates for worker execution", () => {
    expect(getForceExecutionTarget(FORCE_TYPES.GRAVITY_SINKS)).toBe("worker-buffer");
    expect(getForceExecutionTarget(FORCE_TYPES.SEMANTIC_SHELL_FIELD)).toBe("worker-buffer");
  });

  it("classifies unknown force types as unsupported", () => {
    expect(getForceExecutionTarget("custom/unknown")).toBe("unsupported");
    expect(getForceExecutionTarget("custom/pathLabelLegibility")).toBe("unsupported");
    expect(getForceExecutionTarget("custom/cameraPlaneSpread")).toBe("unsupported");
  });

  it("partitions mixed force specs", () => {
    const result = partitionForcePlan([
      spec("charge", FORCE_TYPES.CHARGE),
      spec("cluster", FORCE_TYPES.CLUSTER_META),
      spec("bad", "custom/unknown"),
    ]);

    expect(result.workerSpecs.map((item) => item.id)).toEqual(["charge"]);
    expect(result.metadataSpecs.map((item) => item.id)).toEqual(["cluster"]);
    expect(result.unsupportedSpecs.map((item) => item.id)).toEqual(["bad"]);
  });
});
