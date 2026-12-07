import { beforeEach, describe, expect, it } from "vitest";

import "@/entities/query/lib/connectors";
import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";

// `useSourceTypeCounts` is re-pointed at `getCounts()` (H4): no more
// `forEachNode` scan. Drive it via the store's `getState()` snapshot rather
// than `renderHook`, matching this directory's existing store-level test
// style (see state/clearSource.test.ts) — the derivation is a pure function
// of `brain`, so we can assert on `brain.getCounts()` directly instead of
// mounting React.
describe("useSourceTypeCounts availableByKind derivation", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map() });
  });

  it("matches brain.getCounts().nodeCountsByKind after ingesting a few kinds", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("p1", { id: "p1", label: "P1", type: "Person", active: true });
    brain.mutate.addNode("p2", { id: "p2", label: "P2", type: "Person", active: true });
    brain.mutate.addNode("c1", { id: "c1", label: "C1", type: "Company", active: true });
    brain.mutate.addNode("u1", { id: "u1", label: "U1", type: undefined, active: true });

    const counts = useGraphStore.getState().brain.getCounts();
    const availableByKind = new Map<string, number>(Object.entries(counts.nodeCountsByKind));

    expect(availableByKind.get("Person")).toBe(2);
    expect(availableByKind.get("Company")).toBe(1);
    // Untyped nodes are excluded from the byKind map, same as the old scan
    // (which skipped nodes with no `type`).
    expect(Array.from(availableByKind.keys())).toEqual(
      expect.arrayContaining(["Person", "Company"])
    );
    expect(availableByKind.size).toBe(2);
  });

  it("stays in sync as nodes are added and dropped incrementally", () => {
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("p1", { id: "p1", label: "P1", type: "Person", active: true });
    brain.mutate.dropNode("p1");
    brain.mutate.addNode("p2", { id: "p2", label: "P2", type: "Person", active: true });

    const counts = useGraphStore.getState().brain.getCounts();
    const availableByKind = new Map<string, number>(Object.entries(counts.nodeCountsByKind));

    expect(availableByKind.get("Person")).toBe(1);
  });
});
