import { afterEach, describe, expect, it, vi } from "vitest";

import { goToAdjacentBlock } from "./timelineNavigation";

import type { QuerySequence } from "@/entities/query/model/querySequence";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

// Empty `enables` on every block: `goToBlock`'s reconcile loop then has
// nothing to enable/disable, so this exercises the real `visitBlock` seam
// without needing camera/graph/query fixtures.
const sequence: QuerySequence = {
  id: "seq1",
  title: "Test sequence",
  blocks: [{ id: "b0", enables: [] }, { id: "b1", enables: [] }, { id: "b2", enables: [] }],
};

afterEach(() => {
  useSequenceStore.getState().clear();
});

describe("goToAdjacentBlock", () => {
  it("does nothing with no active sequence", () => {
    expect(() => goToAdjacentBlock("next")).not.toThrow();
    expect(useSequenceStore.getState().currentBlockIndex).toBeNull();
  });

  it("'next' with the timeline unpositioned lands on the first block", async () => {
    useSequenceStore.setState({ sequences: [sequence], activeSequenceId: "seq1", currentBlockIndex: null });

    goToAdjacentBlock("next");
    await vi.waitFor(() => expect(useSequenceStore.getState().currentBlockIndex).toBe(0));
  });

  it("'previous' with the timeline unpositioned is a no-op", () => {
    useSequenceStore.setState({ sequences: [sequence], activeSequenceId: "seq1", currentBlockIndex: null });

    goToAdjacentBlock("previous");
    expect(useSequenceStore.getState().currentBlockIndex).toBeNull();
  });

  it("steps forward and back within bounds", async () => {
    useSequenceStore.setState({ sequences: [sequence], activeSequenceId: "seq1", currentBlockIndex: 1 });

    goToAdjacentBlock("next");
    await vi.waitFor(() => expect(useSequenceStore.getState().currentBlockIndex).toBe(2));

    goToAdjacentBlock("previous");
    await vi.waitFor(() => expect(useSequenceStore.getState().currentBlockIndex).toBe(1));
  });

  it("is a no-op past the last block", () => {
    useSequenceStore.setState({ sequences: [sequence], activeSequenceId: "seq1", currentBlockIndex: 2 });

    goToAdjacentBlock("next");
    expect(useSequenceStore.getState().currentBlockIndex).toBe(2);
  });

  it("is a no-op before the first block", () => {
    useSequenceStore.setState({ sequences: [sequence], activeSequenceId: "seq1", currentBlockIndex: 0 });

    goToAdjacentBlock("previous");
    expect(useSequenceStore.getState().currentBlockIndex).toBe(0);
  });
});
