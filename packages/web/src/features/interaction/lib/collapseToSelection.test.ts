import { afterEach, describe, expect, it } from "vitest";

import {
  COLLAPSE_TO_SELECTION_QUERY_ID,
  collapseToSelection,
  selectionKeepSet,
} from "./collapseToSelection";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { evaluateTraversal } from "@/features/scene/derivation/evaluateTraversal";

// sel — n1 — n2 (a chain), a disjoint junk cycle j1-j2-j3-j1, and an isolated i.
const seed = () => {
  const brain = createGraphologyBrain();
  for (const id of ["sel", "n1", "n2", "j1", "j2", "j3", "i"]) {
    brain.mutate.addNode(id, { id, label: id, type: "Node", active: true });
  }
  const edge = (id: string, s: string, t: string) =>
    brain.mutate.addEdge(id, s, t, { id, source: s, target: t, type: "link", active: true });
  edge("e1", "sel", "n1");
  edge("e2", "n1", "n2");
  edge("j12", "j1", "j2");
  edge("j23", "j2", "j3");
  edge("j31", "j3", "j1"); // cycle, survives every degree-based collapse
  return brain;
};

afterEach(() => {
  useNamedQueryStore.getState().clear();
});

describe("selectionKeepSet", () => {
  it("keeps the selection plus its 1-hop neighbourhood", () => {
    const brain = seed();
    expect([...selectionKeepSet(brain, ["sel"], 1)].sort()).toEqual(["n1", "sel"]);
  });

  it("widens with hop depth", () => {
    const brain = seed();
    expect([...selectionKeepSet(brain, ["sel"], 2)].sort()).toEqual(["n1", "n2", "sel"]);
  });
});

describe("collapseToSelection", () => {
  it("hides everything outside the selection's neighbourhood — cycles and all", () => {
    const brain = seed();

    collapseToSelection(brain, ["sel"], 1);

    const result = evaluateTraversal(brain, useNamedQueryStore.getState().queries);
    // Kept: selection + 1-hop.
    expect(result.hiddenNodeIds.has("sel")).toBe(false);
    expect(result.hiddenNodeIds.has("n1")).toBe(false);
    // Hidden: the 2-hop node, the junk cycle, and the isolated node.
    for (const id of ["n2", "j1", "j2", "j3", "i"]) {
      expect(result.hiddenNodeIds.has(id)).toBe(true);
    }
  });

  it("auto-hides nodes added later (reactive not(byId(keep)) source)", () => {
    const brain = seed();
    collapseToSelection(brain, ["sel"], 1);

    brain.mutate.addNode("late", { id: "late", label: "late", type: "Node", active: true });
    const result = evaluateTraversal(brain, useNamedQueryStore.getState().queries);
    expect(result.hiddenNodeIds.has("late")).toBe(true);
  });

  it("disables the query for an empty selection (nothing hidden)", () => {
    const brain = seed();
    collapseToSelection(brain, ["sel"], 1);
    collapseToSelection(brain, [], 1);

    const q = useNamedQueryStore
      .getState()
      .queries.find((query) => query.id === COLLAPSE_TO_SELECTION_QUERY_ID);
    expect(q?.enabled).toBe(false);
    const result = evaluateTraversal(brain, useNamedQueryStore.getState().queries);
    expect(result.hiddenNodeIds.size).toBe(0);
  });
});
