import { describe, expect, it } from "vitest";

import { planExpansionFan } from "./expansionFan";

describe("planExpansionFan", () => {
  it("is deterministic and ranks scored siblings before unscored siblings", () => {
    const input = {
      parentId: "parent",
      dimensionality: 3 as const,
      projectionFrame: null,
      items: [
        { nodeId: "c", relationshipKey: "member" },
        { nodeId: "b", relationshipKey: "member", score: 0.2 },
        { nodeId: "a", relationshipKey: "member", score: 0.9 },
      ],
    };
    const first = planExpansionFan(input);
    expect(first).toEqual(planExpansionFan(input));
    expect(first.map((target) => target.nodeId)).toEqual(["a", "b", "c"]);
  });

  it("keeps relationship sectors contiguous and has a safe empty result", () => {
    expect(planExpansionFan({ parentId: "p", items: [], dimensionality: 3, projectionFrame: null })).toEqual([]);
    const targets = planExpansionFan({
      parentId: "p",
      dimensionality: 3,
      projectionFrame: null,
      items: [
        { nodeId: "z", relationshipKey: "zeta" },
        { nodeId: "a", relationshipKey: "alpha" },
      ],
    });
    expect(targets.map((target) => target.nodeId)).toEqual(["a", "z"]);
  });

  it("keeps 2D directions in the captured projection plane", () => {
    const targets = planExpansionFan({
      parentId: "p",
      dimensionality: 2,
      projectionFrame: { quaternion: [0, 0, 0, 1], origin: { x: 0, y: 0, z: 0 } },
      items: [{ nodeId: "a", relationshipKey: "other" }],
    });
    expect(targets[0]?.direction.z).toBeCloseTo(0);
  });

  it("uses property geometry to order sectors and allocate their angular spans", () => {
    const targets = planExpansionFan({
      parentId: "p",
      dimensionality: 3,
      projectionFrame: null,
      items: [
        { nodeId: "a", relationshipKey: "P10", sectorOrder: 1, sectorSalience: 0.75 },
        { nodeId: "b", relationshipKey: "P10", sectorOrder: 1, sectorSalience: 0.75 },
        { nodeId: "c", relationshipKey: "P20", sectorOrder: 0, sectorSalience: 1.25 },
        { nodeId: "d", relationshipKey: "P20", sectorOrder: 0, sectorSalience: 1.25 },
      ],
    });

    expect(targets.map((target) => target.nodeId)).toEqual(["c", "d", "a", "b"]);
    const angle = (nodeId: string) => {
      const direction = targets.find((target) => target.nodeId === nodeId)!.direction;
      return Math.atan2(direction.y, direction.x);
    };
    const angularDistance = (left: number, right: number) => {
      const difference = Math.abs(left - right) % (Math.PI * 2);
      return Math.min(difference, Math.PI * 2 - difference);
    };
    expect(angularDistance(angle("c"), angle("d"))).toBeGreaterThan(
      angularDistance(angle("a"), angle("b")),
    );
  });
});
