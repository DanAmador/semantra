import { describe, expect, it } from "vitest";

import { shouldRecreateSimulationForNodes } from "@/features/scene/graph/simulation/hooks/useSimulationRunner";
import type { SimulationNode } from "@/features/scene/graph/simulation/state";

describe("simulation topology invalidation", () => {
  it("recreates simulation only when node membership changes", () => {
    const stableNodes: SimulationNode[] = [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ];
    const nodeLookup = new Map([
      ["a", stableNodes[0]],
      ["b", stableNodes[1]],
    ]);

    expect(
      shouldRecreateSimulationForNodes({
        nodes: stableNodes,
        hasSimulation: true,
        nodeLookup,
      })
    ).toBe(false);

    expect(
      shouldRecreateSimulationForNodes({
        nodes: [
          { id: "a", label: "A" },
          { id: "c", label: "C" },
        ],
        hasSimulation: true,
        nodeLookup,
      })
    ).toBe(true);
  });
});
