import { describe, expect, it } from "vitest";

import { planSemanticExpansionLayout } from "./semanticExpansionLayout";

describe("planSemanticExpansionLayout", () => {
  it("is deterministic and keeps a semantic community adjacent inside its relationship sector", () => {
    const input = {
      parentId: "p",
      dimensionality: 3 as const,
      projectionFrame: null,
      items: [
        { nodeId: "a", relationshipKey: "P31", vector: new Float32Array([1, 0]) },
        { nodeId: "b", relationshipKey: "P31", vector: new Float32Array([0.99, 0.01]) },
        { nodeId: "c", relationshipKey: "P31", vector: new Float32Array([-1, 0]) },
        { nodeId: "d", relationshipKey: "P279" },
      ],
    };
    const targets = planSemanticExpansionLayout(input);
    expect(targets).toEqual(planSemanticExpansionLayout(input));
    expect(targets.find((target) => target.nodeId === "a")?.clusterId)
      .toBe(targets.find((target) => target.nodeId === "b")?.clusterId);
    expect(targets.find((target) => target.nodeId === "c")?.clusterId)
      .not.toBe(targets.find((target) => target.nodeId === "a")?.clusterId);
    const orderedIds = targets.map((target) => target.nodeId);
    expect(Math.abs(orderedIds.indexOf("a") - orderedIds.indexOf("b"))).toBe(1);
  });

  it("keeps 2D targets in the captured plane and treats vector-missing children as singletons", () => {
    const targets = planSemanticExpansionLayout({
      parentId: "p",
      dimensionality: 2,
      projectionFrame: { quaternion: [0, 0, 0, 1], origin: { x: 0, y: 0, z: 0 } },
      items: [
        { nodeId: "a", relationshipKey: "P31" },
        { nodeId: "b", relationshipKey: "P31" },
      ],
    });
    expect(targets.map((target) => target.clusterId)).toEqual(["P31:0", "P31:1"]);
    expect(targets.every((target) => Math.abs(target.direction.z) < 1e-8)).toBe(true);
  });
});
