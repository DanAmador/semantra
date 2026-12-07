import { describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";

type Brain = ReturnType<typeof createGraphologyBrain>;

function addNode(brain: Brain, id: string) {
  brain.mutate.addNode(id, { id, label: id, type: "Person", active: true });
}

function addEdge(brain: Brain, source: string, target: string) {
  const id = `${source}->${target}`;
  brain.mutate.addEdge(id, source, target, {
    id,
    source,
    target,
    type: "knows",
    active: true,
  });
}

/**
 * Two disjoint 3-node cliques (fully connected within) joined by a SINGLE
 * bridge edge. The dense intra-clique wiring plus the lone bridge is the
 * canonical two-community structure Louvain must recover.
 */
function seedTwoCliques(brain: Brain) {
  const a = ["a0", "a1", "a2"];
  const b = ["b0", "b1", "b2"];
  [...a, ...b].forEach((id) => addNode(brain, id));

  // Clique A (triangle).
  addEdge(brain, "a0", "a1");
  addEdge(brain, "a1", "a2");
  addEdge(brain, "a2", "a0");

  // Clique B (triangle).
  addEdge(brain, "b0", "b1");
  addEdge(brain, "b1", "b2");
  addEdge(brain, "b2", "b0");

  // Single bridge between the two cliques.
  addEdge(brain, "a0", "b0");
}

describe("communitiesFeature (louvain)", () => {
  it("recovers exactly 2 communities for two cliques joined by one bridge", () => {
    const brain = createGraphologyBrain();
    seedTwoCliques(brain);

    const { count, assignments } = brain.getCommunities();

    expect(count).toBe(2);
    // Each clique lands in a single community; the two cliques differ.
    expect(assignments.get("a0")).toBe(assignments.get("a1"));
    expect(assignments.get("a0")).toBe(assignments.get("a2"));
    expect(assignments.get("b0")).toBe(assignments.get("b1"));
    expect(assignments.get("b0")).toBe(assignments.get("b2"));
    expect(assignments.get("a0")).not.toBe(assignments.get("b0"));
  });

  it("returns STABLE assignments across 3 consecutive calls (seeded rng)", () => {
    const brain = createGraphologyBrain();
    seedTwoCliques(brain);

    const snapshot = () =>
      [...brain.getCommunities().assignments.entries()].sort(([a], [b]) =>
        a.localeCompare(b)
      );

    const first = snapshot();
    const second = snapshot();
    const third = snapshot();

    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });
});
