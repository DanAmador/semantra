import { describe, expect, it } from "vitest";

import { FORCE_TYPES } from "./forceTypes";
import { buildSimulationPlan, getWorkerExecutableLayers } from "./simulationPlan";
import type { ForceSpec } from "./types";

const spec = (id: string, type: string): ForceSpec => ({
  id,
  type,
  enabled: true,
  params: {},
});

describe("SimulationPlan", () => {
  it("classifies every known force layer explicitly", () => {
    const plan = buildSimulationPlan({
      generation: 7,
      specs: [
        spec("link", "d3/link"),
        spec("query-tug", FORCE_TYPES.LOCAL_QUERY_TUGS),
        spec("gravity", FORCE_TYPES.GRAVITY_SINKS),
        spec("cluster", FORCE_TYPES.CLUSTER_META),
        spec("unknown", "custom/missing"),
      ],
    });

    expect(plan.generation).toBe(7);
    expect(plan.workerD3Adapter.map((layer) => layer.spec.id)).toEqual([
      "link",
      "query-tug",
    ]);
    expect(plan.workerBufferKernel.map((layer) => layer.spec.id)).toEqual(["gravity"]);
    expect(plan.metadata.map((layer) => layer.spec.id)).toEqual(["cluster"]);
    expect(plan.unsupported.map((layer) => layer.spec.id)).toEqual(["unknown"]);
    expect(plan.workerLayers.map((layer) => layer.id)).toEqual([
      "link",
      "query-tug",
      "gravity",
    ]);
    expect(plan.warnings).toEqual([
      {
        code: "unsupported-force",
        id: "unknown",
        type: "custom/missing",
        target: "unsupported",
      },
    ]);
  });

  it("returns only worker-executable layers for worker messages", () => {
    const plan = buildSimulationPlan({
      generation: 1,
      specs: [
        spec("charge", "d3/manyBody"),
        spec("semantic", FORCE_TYPES.SEMANTIC_SHELL_FIELD),
      ],
    });

    expect(getWorkerExecutableLayers(plan).map((layer) => layer.spec.id)).toEqual([
      "charge",
      "semantic",
    ]);
    expect(plan.workerLayers.map((layer) => layer.id)).toEqual(["charge", "semantic"]);
  });

  it("declares runtime requirements from force specs", () => {
    const plan = buildSimulationPlan({
      generation: 1,
      specs: [
        spec("collide", FORCE_TYPES.COLLIDE),
        spec("x", FORCE_TYPES.X),
        {
          ...spec("semantic", FORCE_TYPES.SEMANTIC_SHELL_FIELD),
          params: {
            sinks: [
              { id: "sink-b", conceptId: "b" },
              { id: "sink-a", conceptId: "a" },
            ],
          },
        },
      ],
    });

    expect(plan.runtimeRequirements).toEqual({
      nodeScales: true,
      clusterTargets: true,
      semanticInfluences: ["sink-a", "sink-b"],
      constraintBuffer: true,
    });
  });
});
