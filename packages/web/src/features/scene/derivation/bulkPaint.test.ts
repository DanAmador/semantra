import { describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";

// GR4: the bulk-paint path (`updateEachNode`/`updateEachEdge`) applies a whole
// pass in ONE graphology call and emits exactly ONE
// `eachNodeAttributesUpdated`/`eachEdgeAttributesUpdated` event — collapsing the
// old per-item fan-out into a single dispatcher notification. This test seeds a
// 500-node brain, runs one bulk paint, and asserts the single-event contract
// plus the member/non-member value logic.
const seedBrain = (count: number) => {
  const brain = createGraphologyBrain();
  for (let i = 0; i < count; i += 1) {
    const id = `n${i}`;
    brain.mutate.addNode(id, { id, label: id, type: "Node", active: true });
  }
  return brain;
};

describe("bulk-paint path (updateEachNode)", () => {
  it("emits exactly ONE eachNodeAttributesUpdated for a bulk paint and paints only members", () => {
    const brain = seedBrain(500);

    // Paint isActive=true on a small member set; leave everyone else untouched.
    const members = new Set(["n1", "n42", "n499"]);

    let eachEvents = 0;
    let lastHints: unknown;
    brain.on("eachNodeAttributesUpdated", (payload) => {
      eachEvents += 1;
      lastHints = payload.hints;
    });

    brain.updateEachNode(
      (id, attrs) => {
        if (members.has(id)) {
          if (attrs.isActive === true) return attrs;
          return { ...attrs, isActive: true };
        }
        return attrs;
      },
      { attributes: ["isActive"] }
    );

    // ONE batch event regardless of how many nodes flipped.
    expect(eachEvents).toBe(1);
    expect(lastHints).toEqual({ attributes: ["isActive"] });

    // Members painted, non-members untouched.
    expect(brain.graph.getNodeAttribute("n1", "isActive")).toBe(true);
    expect(brain.graph.getNodeAttribute("n42", "isActive")).toBe(true);
    expect(brain.graph.getNodeAttribute("n499", "isActive")).toBe(true);
    expect(brain.graph.getNodeAttribute("n0", "isActive")).toBeUndefined();
    expect(brain.graph.getNodeAttribute("n250", "isActive")).toBeUndefined();
  });
});
