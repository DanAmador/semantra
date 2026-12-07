import { describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";

type Brain = ReturnType<typeof createGraphologyBrain>;

function addNode(brain: Brain, id: string, type: string) {
  brain.mutate.addNode(id, { id, label: id, type, active: true });
}

function addEdge(brain: Brain, source: string, target: string, type: string) {
  const id = `${source}->${target}`;
  brain.mutate.addEdge(id, source, target, {
    id,
    source,
    target,
    type,
    active: true,
  });
}

describe("countsFeature bulk-paint regression", () => {
  it("keeps activeNodeCountsByKind fresh across a BULK updateEachNode active paint", () => {
    const brain = createGraphologyBrain();

    addNode(brain, "p0", "Person");
    addNode(brain, "p1", "Person");
    addNode(brain, "p2", "Person");
    addNode(brain, "o0", "Org");
    addNode(brain, "o1", "Org");

    expect(brain.getCounts().activeNodeCountsByKind).toEqual({
      Person: 3,
      Org: 2,
    });

    // Bulk-deactivate two Person nodes in a single graphology pass, mirroring
    // how node hide/reveal, collapse, and prune-orphans paint `active`.
    brain.mutate.updateEachNode(
      (id, attrs) => {
        if (id === "p0" || id === "p1") {
          return { ...attrs, active: false };
        }
        return attrs;
      },
      { attributes: ["active"] }
    );

    expect(brain.getCounts().activeNodeCountsByKind).toEqual({
      Person: 1,
      Org: 2,
    });

    // Node kind counts (structural, non-active) must be untouched.
    expect(brain.getCounts().nodeCountsByKind).toEqual({
      Person: 3,
      Org: 2,
    });
  });

  it("keeps activeLinkCountsByKind fresh across a BULK updateEachEdge active paint", () => {
    const brain = createGraphologyBrain();

    addNode(brain, "a", "Person");
    addNode(brain, "b", "Person");
    addNode(brain, "c", "Person");
    addEdge(brain, "a", "b", "knows");
    addEdge(brain, "b", "c", "knows");
    addEdge(brain, "a", "c", "mentors");

    expect(brain.getCounts().activeLinkCountsByKind).toEqual({
      knows: 2,
      mentors: 1,
    });

    // Bulk edge-kind masking: deactivate every `knows` edge in one pass.
    brain.mutate.updateEachEdge(
      (_id, attrs) => {
        if (attrs.type === "knows") {
          return { ...attrs, active: false };
        }
        return attrs;
      },
      { attributes: ["active"] }
    );

    expect(brain.getCounts().activeLinkCountsByKind).toEqual({
      mentors: 1,
    });
  });

  it("does NOT rescan (counts stay correct + unchanged) on a pure-paint bulk hint like isDimmed", () => {
    const brain = createGraphologyBrain();
    addNode(brain, "p0", "Person");
    addNode(brain, "p1", "Person");

    const before = brain.getCounts();

    brain.mutate.updateEachNode(
      (_id, attrs) => ({ ...attrs, isDimmed: true }),
      { attributes: ["isDimmed"] }
    );

    // Counts are recomputed as plain objects each call, so compare by value;
    // the point is the bulk isDimmed paint must not perturb active/kind counts.
    expect(brain.getCounts()).toEqual(before);
  });
});
