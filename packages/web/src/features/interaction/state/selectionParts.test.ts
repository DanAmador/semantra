import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { clearSelection, selectNode } from "./selectionActions";
import { reconcileParts, useSelectionPartsStore } from "./selectionParts";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

const parts = () => useSelectionPartsStore.getState().parts.map((part) => ({ ...part, nodeIds: [...part.nodeIds] }));

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  clearSelection("all");
});
afterEach(() => clearSelection("all"));

describe("the selection's parts (a path runs through them in order)", () => {
  it("a plain click makes the selection one node part; a box, one box part", () => {
    selectNode("a", "replace");
    expect(parts()).toEqual([{ kind: "node", nodeIds: ["a"] }]);
    selectNode(["a", "b", "c"], "replace");
    expect(parts()).toEqual([{ kind: "box", nodeIds: ["a", "b", "c"] }]);
  });

  it("adding collects parts in the order they were picked, never a node twice", () => {
    selectNode("a", "replace");
    selectNode("b", "add");
    selectNode(["a", "c", "d"], "add");
    expect(parts()).toEqual([
      { kind: "node", nodeIds: ["a"] },
      { kind: "node", nodeIds: ["b"] },
      { kind: "box", nodeIds: ["c", "d"] },
    ]);
    selectNode("b", "add");
    expect(parts()).toHaveLength(3);
  });

  it("a Group stays whole as its own part, even with members picked before", () => {
    selectNode("a", "replace");
    selectNode(["a", "b"], "add", { kind: "group", label: "Frame" });
    expect(parts()).toEqual([
      { kind: "node", nodeIds: ["a"] },
      { kind: "group", label: "Frame", nodeIds: ["a", "b"] },
    ]);
  });

  it("taking a node back takes it out of its part, and an emptied part drops", () => {
    selectNode("a", "replace");
    selectNode(["b", "c"], "add", { kind: "group", label: "Wheel" });
    selectNode("a", "remove");
    selectNode("b", "remove");
    expect(parts()).toEqual([{ kind: "group", label: "Wheel", nodeIds: ["c"] }]);
  });

  it("clearing the selection clears its parts", () => {
    selectNode(["a", "b"], "replace", { kind: "group", label: "Frame" });
    clearSelection("all");
    expect(parts()).toEqual([]);
  });
});

describe("reconcileParts", () => {
  it("keeps only what is selected, and gives a selected node no part holds a part of its own", () => {
    const recorded = [
      { kind: "group" as const, label: "Frame", nodeIds: ["a", "b"] },
      { kind: "node" as const, nodeIds: ["c"] },
    ];
    expect(reconcileParts(recorded, new Set(["b", "d"]))).toEqual([
      { kind: "group", label: "Frame", nodeIds: ["b"] },
      { kind: "node", nodeIds: ["d"] },
    ]);
  });
});
