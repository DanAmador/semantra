import { describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";

/** Seed a directed star: one hub with `spokes` leaves pointing at it. */
function seedStar(brain: ReturnType<typeof createGraphologyBrain>, spokes: number) {
  brain.mutate.addNode("hub", { id: "hub", label: "Hub", type: "Person", active: true });
  for (let i = 0; i < spokes; i += 1) {
    const spokeId = `spoke-${i}`;
    brain.mutate.addNode(spokeId, {
      id: spokeId,
      label: `Spoke ${i}`,
      type: "Person",
      active: true,
    });
    brain.mutate.addEdge(`edge-${i}`, spokeId, "hub", {
      id: `edge-${i}`,
      source: spokeId,
      target: "hub",
      type: "knows",
      active: true,
    });
  }
}

describe("metricsFeature (centrality)", () => {
  it("ranks the hub first by pagerank on a seeded star graph", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 5);

    expect(brain.getTopHubs("pagerank", 1)).toEqual(["hub"]);
  });

  it("ranks the hub first by degree and betweenness too", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 5);

    expect(brain.getTopHubs("degree", 1)).toEqual(["hub"]);
    expect(brain.getTopHubs("betweenness", 1)).toEqual(["hub"]);
  });

  it("returns the SAME result object on a cache hit at an unchanged topologyVersion", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 5);

    const first = brain.getCentrality("pagerank");
    const second = brain.getCentrality("pagerank");

    // Same reference => compute() ran once (cache hit, no recompute).
    expect(second).toBe(first);
    expect(first.truncated).toBe(false);
  });

  it("does NOT invalidate the cache on a paint-only mutation", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 5);

    const before = brain.getCentrality("pagerank");
    const topoBefore = brain.topologyVersion;

    // isDimmed is a paint attribute → version bumps, topologyVersion does not.
    brain.mutate.updateNode("hub", { isDimmed: true });

    expect(brain.topologyVersion).toBe(topoBefore);
    // Cache still keyed on the unchanged topologyVersion → same object, no recompute.
    expect(brain.getCentrality("pagerank")).toBe(before);
  });

  it("invalidates the cache on a topology-changing mutation", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 5);

    const before = brain.getCentrality("pagerank");
    brain.mutate.addNode("late", { id: "late", label: "Late", type: "Person", active: true });

    expect(brain.getCentrality("pagerank")).not.toBe(before);
  });

  it("excludes inactive nodes from the ranking when activeOnly is set", () => {
    const brain = createGraphologyBrain();
    seedStar(brain, 5);

    // Make the hub inactive; every spoke stays active.
    brain.mutate.updateNode("hub", { active: false });

    const active = brain.getCentrality("pagerank", { activeOnly: true });
    expect(active.scores.has("hub")).toBe(false);

    // The full graph still includes the hub.
    const all = brain.getCentrality("pagerank", { activeOnly: false });
    expect(all.scores.has("hub")).toBe(true);

    // Top hub over the active-only subgraph is no longer the (now inactive) hub.
    expect(brain.getTopHubs("pagerank", 1, { activeOnly: true })).not.toEqual(["hub"]);
  });
});
