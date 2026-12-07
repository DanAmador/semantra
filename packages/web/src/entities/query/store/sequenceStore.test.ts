import { beforeEach, describe, expect, it } from "vitest";

import { activeSequenceOf, selectHasActiveSequence, useSequenceStore } from "./sequenceStore";

const block = (id: string, enables: string[] = []) => ({ id, enables });

describe("sequenceStore", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
  });

  it("creates a sequence on the first capture rather than no-opping", () => {
    useSequenceStore.getState().appendBlock(block("b1", ["seed"]), "My sequence");
    const state = useSequenceStore.getState();
    expect(state.sequences).toHaveLength(1);
    expect(state.sequences[0]!.title).toBe("My sequence");
    expect(state.activeSequenceId).toBe(state.sequences[0]!.id);
    expect(state.currentBlockIndex).toBe(0);
  });

  it("appends to the active sequence and advances the position", () => {
    const store = useSequenceStore.getState();
    store.appendBlock(block("b1"));
    store.appendBlock(block("b2"));
    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks.map((b) => b.id)).toEqual(["b1", "b2"]);
    expect(state.currentBlockIndex).toBe(1);
  });

  // Capture semantics: a new block lands right AFTER the one the visitor is on,
  // and becomes current. It never lands out of sight at the far end, and it
  // never replaces the current block.
  it("inserts after the CURRENT block, not at the end, and selects the new one", () => {
    const store = useSequenceStore.getState();
    store.appendBlock(block("b1"));
    store.appendBlock(block("b2"));
    store.appendBlock(block("b3"));
    store.setCurrentBlockIndex(0);

    store.appendBlock(block("new"));

    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks.map((b) => b.id)).toEqual(["b1", "new", "b2", "b3"]);
    expect(state.currentBlockIndex).toBe(1);
  });

  it("appends at the end when the timeline is not positioned on any block", () => {
    useSequenceStore
      .getState()
      .setSequences([{ id: "s1", title: "S", blocks: [block("b1"), block("b2")] }], "s1");
    expect(useSequenceStore.getState().currentBlockIndex).toBeNull();

    useSequenceStore.getState().appendBlock(block("new"));

    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks.map((b) => b.id)).toEqual(["b1", "b2", "new"]);
    expect(state.currentBlockIndex).toBe(2);
  });

  it("keeps exactly one sequence active on hydrate and drops runtime observations", () => {
    const store = useSequenceStore.getState();
    store.appendBlock(block("b1"));
    store.setBlockStats("b1", { nodes: 5, edges: 2, kinds: [] });

    const hydrated: Array<QuerySequenceLike> = [
      { id: "s1", title: "One", blocks: [block("x")] },
      { id: "s2", title: "Two", blocks: [block("y")] },
    ];
    useSequenceStore.getState().setSequences(hydrated as never, "s2");

    const state = useSequenceStore.getState();
    expect(state.activeSequenceId).toBe("s2");
    expect(state.statsByBlockId).toEqual({});
    expect(state.currentBlockIndex).toBeNull();
  });

  it("falls back to the first sequence when the stored active id is dangling", () => {
    useSequenceStore
      .getState()
      .setSequences([{ id: "s1", title: "One", blocks: [] }] as never, "gone");
    expect(useSequenceStore.getState().activeSequenceId).toBe("s1");
  });

  it("reports no active sequence when the active one has no blocks", () => {
    useSequenceStore.getState().setSequences([{ id: "s1", title: "One", blocks: [] }] as never);
    expect(selectHasActiveSequence(useSequenceStore.getState())).toBe(false);
  });
});

describe("setBlockLabel", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
  });

  it("sets a label on the named block", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().setBlockLabel("b1", "Seed the graph");
    expect(activeSequenceOf(useSequenceStore.getState())!.blocks[0]!.label).toBe(
      "Seed the graph",
    );
  });

  it("trims surrounding whitespace", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().setBlockLabel("b1", "  Seed  ");
    expect(activeSequenceOf(useSequenceStore.getState())!.blocks[0]!.label).toBe("Seed");
  });

  it("clears the label to undefined when set to blank, restoring the Block N fallback", () => {
    // An empty string would persist as a real value and render as an empty title.
    // Absent is the only state the thumbnail's `Block N` fallback recognizes.
    useSequenceStore.getState().appendBlock({ id: "b1", enables: [], label: "Old" });
    useSequenceStore.getState().setBlockLabel("b1", "   ");
    expect(activeSequenceOf(useSequenceStore.getState())!.blocks[0]!.label).toBeUndefined();
    expect("label" in activeSequenceOf(useSequenceStore.getState())!.blocks[0]!).toBe(false);
  });

  it("renames a block in a sequence that is not the active one", () => {
    // Renaming must not depend on the block being current: the thumbnail context
    // menu can target any block, and renaming never moves the scene.
    useSequenceStore.getState().setSequences(
      [
        { id: "s1", title: "One", blocks: [{ id: "x", enables: [] }] },
        { id: "s2", title: "Two", blocks: [{ id: "y", enables: [] }] },
      ] as never,
      "s2",
    );
    useSequenceStore.getState().setBlockLabel("x", "Renamed");
    expect(useSequenceStore.getState().sequences[0]!.blocks[0]!.label).toBe("Renamed");
  });

  it("ignores an unknown block id", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    expect(() => useSequenceStore.getState().setBlockLabel("nope", "x")).not.toThrow();
  });
});

describe("removeBlock", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
  });

  it("removes the named block from the sequence", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().removeBlock("b1");
    expect(activeSequenceOf(useSequenceStore.getState())!.blocks.map((b) => b.id)).toEqual([
      "b2",
    ]);
  });

  it("decrements currentBlockIndex when a block before the current one is removed", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().appendBlock(block("b3"));
    useSequenceStore.getState().setCurrentBlockIndex(2); // b3 is current
    useSequenceStore.getState().removeBlock("b1");
    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks.map((b) => b.id)).toEqual(["b2", "b3"]);
    expect(state.currentBlockIndex).toBe(1); // still points at b3
  });

  it("leaves currentBlockIndex unchanged when a block after the current one is removed", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().appendBlock(block("b3"));
    useSequenceStore.getState().setCurrentBlockIndex(0); // b1 is current
    useSequenceStore.getState().removeBlock("b3");
    const state = useSequenceStore.getState();
    expect(state.currentBlockIndex).toBe(0); // still points at b1
  });

  it("lands on the previous block when the current block itself is removed mid-sequence", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().appendBlock(block("b3"));
    useSequenceStore.getState().setCurrentBlockIndex(1); // b2 is current
    useSequenceStore.getState().removeBlock("b2");
    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks.map((b) => b.id)).toEqual(["b1", "b3"]);
    expect(state.currentBlockIndex).toBe(0); // lands on b1, the previous block
  });

  it("lands on the block that shifted up when the first block is current and removed", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().setCurrentBlockIndex(0); // b1 is current, no previous block
    useSequenceStore.getState().removeBlock("b1");
    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks.map((b) => b.id)).toEqual(["b2"]);
    expect(state.currentBlockIndex).toBe(0); // lands on b2, which shifted into index 0
  });

  it("sets currentBlockIndex to null when the last remaining block is removed", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().removeBlock("b1");
    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks).toEqual([]);
    expect(state.currentBlockIndex).toBeNull();
  });

  it("does not touch currentBlockIndex when the removed block is in a non-active sequence", () => {
    useSequenceStore.getState().setSequences(
      [
        { id: "s1", title: "One", blocks: [block("x"), block("y")] },
        { id: "s2", title: "Two", blocks: [block("a")] },
      ] as never,
      "s2",
    );
    useSequenceStore.getState().setCurrentBlockIndex(0);
    useSequenceStore.getState().removeBlock("x");
    const state = useSequenceStore.getState();
    expect(state.sequences[0]!.blocks.map((b) => b.id)).toEqual(["y"]);
    expect(state.currentBlockIndex).toBe(0);
  });

  it("ignores an unknown block id", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    expect(() => useSequenceStore.getState().removeBlock("nope")).not.toThrow();
    expect(activeSequenceOf(useSequenceStore.getState())!.blocks).toHaveLength(1);
  });
});

describe("recaptureBlock", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
  });

  it("replaces the block's enables list, preserving id and label", () => {
    useSequenceStore.getState().appendBlock({ id: "b1", enables: ["seed"], label: "Seed" });
    useSequenceStore.getState().recaptureBlock("b1", ["seed", "path"]);
    const b = activeSequenceOf(useSequenceStore.getState())!.blocks[0]!;
    expect(b.id).toBe("b1");
    expect(b.label).toBe("Seed");
    expect(b.enables).toEqual(["seed", "path"]);
  });

  it("does not touch currentBlockIndex", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().setCurrentBlockIndex(0);
    useSequenceStore.getState().recaptureBlock("b2", ["x"]);
    expect(useSequenceStore.getState().currentBlockIndex).toBe(0);
  });

  it("recaptures a block in a sequence that is not the active one", () => {
    useSequenceStore.getState().setSequences(
      [
        { id: "s1", title: "One", blocks: [block("x", ["old"])] },
        { id: "s2", title: "Two", blocks: [block("y")] },
      ] as never,
      "s2",
    );
    useSequenceStore.getState().recaptureBlock("x", ["new"]);
    expect(useSequenceStore.getState().sequences[0]!.blocks[0]!.enables).toEqual(["new"]);
  });

  it("ignores an unknown block id", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    expect(() => useSequenceStore.getState().recaptureBlock("nope", ["x"])).not.toThrow();
  });
});

describe("moveBlock", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
  });

  it("swaps a block left with its predecessor", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().appendBlock(block("b3"));
    useSequenceStore.getState().moveBlock("b2", "left");
    expect(activeSequenceOf(useSequenceStore.getState())!.blocks.map((b) => b.id)).toEqual([
      "b2",
      "b1",
      "b3",
    ]);
  });

  it("swaps a block right with its successor", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().appendBlock(block("b3"));
    useSequenceStore.getState().moveBlock("b2", "right");
    expect(activeSequenceOf(useSequenceStore.getState())!.blocks.map((b) => b.id)).toEqual([
      "b1",
      "b3",
      "b2",
    ]);
  });

  it("no-ops moving the first block left", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().moveBlock("b1", "left");
    expect(activeSequenceOf(useSequenceStore.getState())!.blocks.map((b) => b.id)).toEqual([
      "b1",
      "b2",
    ]);
  });

  it("no-ops moving the last block right", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().moveBlock("b2", "right");
    expect(activeSequenceOf(useSequenceStore.getState())!.blocks.map((b) => b.id)).toEqual([
      "b1",
      "b2",
    ]);
  });

  it("keeps currentBlockIndex on the moved block when it is current (moving right)", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().appendBlock(block("b3"));
    useSequenceStore.getState().setCurrentBlockIndex(1); // b2 is current
    useSequenceStore.getState().moveBlock("b2", "right");
    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks.map((b) => b.id)).toEqual(["b1", "b3", "b2"]);
    expect(state.currentBlockIndex).toBe(2); // still points at b2
  });

  it("keeps currentBlockIndex on the moved block when it is current (moving left)", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().appendBlock(block("b3"));
    useSequenceStore.getState().setCurrentBlockIndex(2); // b3 is current
    useSequenceStore.getState().moveBlock("b3", "left");
    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks.map((b) => b.id)).toEqual(["b1", "b3", "b2"]);
    expect(state.currentBlockIndex).toBe(1); // still points at b3
  });

  it("keeps currentBlockIndex pointing at the same block when another block moves across it", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    useSequenceStore.getState().appendBlock(block("b2"));
    useSequenceStore.getState().appendBlock(block("b3"));
    useSequenceStore.getState().setCurrentBlockIndex(1); // b2 is current
    useSequenceStore.getState().moveBlock("b3", "left"); // swaps b2 and b3
    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks.map((b) => b.id)).toEqual(["b1", "b3", "b2"]);
    expect(state.currentBlockIndex).toBe(2); // still points at b2
  });

  it("does not touch currentBlockIndex when moving a block in a non-active sequence", () => {
    useSequenceStore.getState().setSequences(
      [
        { id: "s1", title: "One", blocks: [block("x"), block("y")] },
        { id: "s2", title: "Two", blocks: [block("a")] },
      ] as never,
      "s2",
    );
    useSequenceStore.getState().setCurrentBlockIndex(0);
    useSequenceStore.getState().moveBlock("x", "right");
    const state = useSequenceStore.getState();
    expect(state.sequences[0]!.blocks.map((b) => b.id)).toEqual(["y", "x"]);
    expect(state.currentBlockIndex).toBe(0);
  });

  it("ignores an unknown block id", () => {
    useSequenceStore.getState().appendBlock(block("b1"));
    expect(() => useSequenceStore.getState().moveBlock("nope", "left")).not.toThrow();
  });
});

interface QuerySequenceLike {
  id: string;
  title: string;
  blocks: Array<{ id: string; enables: string[] }>;
}

// Review M9: `currentBlockIndex` is an index and can outlive its block.
describe("appendBlock with a stale position", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
  });

  it("appends at the end when the current index points past the last block", () => {
    const store = useSequenceStore.getState();
    store.appendBlock(block("b1"));
    store.appendBlock(block("b2"));
    useSequenceStore.setState({ currentBlockIndex: 7 });

    useSequenceStore.getState().appendBlock(block("new"));

    const state = useSequenceStore.getState();
    expect(activeSequenceOf(state)!.blocks.map((b) => b.id)).toEqual(["b1", "b2", "new"]);
    expect(state.currentBlockIndex).toBe(2);
  });
});

// Used to upgrade a stored copy of a shipped sequence (the demo tour) without
// the collateral `setSequences` causes: it wipes every sequence's runtime stats
// and the current position, which an additive upgrade must never do.
describe("replaceSequence", () => {
  const mine = { id: "seq-mine", title: "Mine", blocks: [block("m1", ["a"])] };
  const old = { id: "seq-old", title: "Old", blocks: [block("o1", ["x"]), block("o2", ["x"])] };
  const next = { id: "seq-new", title: "New", blocks: [block("o1", ["x"]), block("n2", ["y"])] };

  beforeEach(() => {
    useSequenceStore.getState().clear();
  });

  it("replaces in place, keeping every other sequence and its position in the list", () => {
    useSequenceStore.getState().setSequences([old, mine], "seq-mine");

    useSequenceStore.getState().replaceSequence("seq-old", next);

    const { sequences } = useSequenceStore.getState();
    expect(sequences.map((s) => s.id)).toEqual(["seq-new", "seq-mine"]);
    expect(sequences[1]).toBe(mine);
  });

  it("leaves other sequences' stats and the position alone when the replaced one is not active", () => {
    useSequenceStore.getState().setSequences([old, mine], "seq-mine");
    useSequenceStore.getState().setCurrentBlockIndex(0);
    useSequenceStore.getState().setBlockStats("m1", { nodes: 2, edges: 1, kinds: [] });

    useSequenceStore.getState().replaceSequence("seq-old", next);

    const state = useSequenceStore.getState();
    expect(state.activeSequenceId).toBe("seq-mine");
    expect(state.currentBlockIndex).toBe(0);
    expect(state.statsByBlockId.m1).toEqual({ nodes: 2, edges: 1, kinds: [] });
  });

  it("follows an ACTIVE replaced sequence to its new id and unpositions it", () => {
    useSequenceStore.getState().setSequences([old, mine], "seq-old");
    useSequenceStore.getState().setCurrentBlockIndex(1);

    useSequenceStore.getState().replaceSequence("seq-old", next);

    const state = useSequenceStore.getState();
    expect(state.activeSequenceId).toBe("seq-new");
    // Its blocks changed under the index, so the index no longer means anything.
    expect(state.currentBlockIndex).toBeNull();
  });

  it("drops runtime stats for blocks whose declared set changed or that are gone, and keeps the rest", () => {
    useSequenceStore.getState().setSequences([old, mine], "seq-mine");
    const store = useSequenceStore.getState();
    store.setBlockStats("o1", { nodes: 1, edges: 0, kinds: [] });
    store.setBlockStats("o2", { nodes: 2, edges: 0, kinds: [] });
    store.setBlockFailures("o2", ["x"]);

    useSequenceStore.getState().replaceSequence("seq-old", next);

    const state = useSequenceStore.getState();
    expect(state.statsByBlockId.o1).toEqual({ nodes: 1, edges: 0, kinds: [] });
    expect(state.statsByBlockId.o2).toBeUndefined();
    expect(state.failedHandlesByBlockId.o2).toBeUndefined();
  });

  it("removes the sequence when given null, landing an active pointer on the first remaining one", () => {
    useSequenceStore.getState().setSequences([old, mine], "seq-old");

    useSequenceStore.getState().replaceSequence("seq-old", null);

    const state = useSequenceStore.getState();
    expect(state.sequences.map((s) => s.id)).toEqual(["seq-mine"]);
    expect(state.activeSequenceId).toBe("seq-mine");
  });

  it("is a no-op for an unknown id", () => {
    useSequenceStore.getState().setSequences([mine], "seq-mine");
    const before = useSequenceStore.getState().sequences;
    useSequenceStore.getState().replaceSequence("nope", next);
    expect(useSequenceStore.getState().sequences).toBe(before);
  });
});

// The additive way to add a shipped sequence (the demo tour). `setSequences`
// wipes every sequence's runtime counts and failures, which an install into a
// visitor's existing workspace must never do.
describe("addSequence", () => {
  const mine = { id: "seq-mine", title: "Mine", blocks: [block("m1", ["a"]), block("m2", ["b"])] };
  const tour = { id: "seq-tour", title: "Tour", blocks: [block("t1", ["x"])] };

  beforeEach(() => {
    useSequenceStore.getState().clear();
  });

  it("appends without touching any existing sequence's counts, failures, or place in the list", () => {
    useSequenceStore.getState().setSequences([mine], "seq-mine");
    useSequenceStore.getState().setBlockStats("m1", { nodes: 4, edges: 3, kinds: [] });
    useSequenceStore.getState().setBlockFailures("m2", ["b"]);

    useSequenceStore.getState().addSequence(tour, { activate: true });

    const state = useSequenceStore.getState();
    expect(state.sequences.map((s) => s.id)).toEqual(["seq-mine", "seq-tour"]);
    expect(state.sequences[0]).toBe(mine);
    expect(state.statsByBlockId.m1).toEqual({ nodes: 4, edges: 3, kinds: [] });
    expect(state.failedHandlesByBlockId.m2).toEqual(["b"]);
  });

  // The position is an index into the ACTIVE sequence, so activating another
  // one unpositions it, exactly like `setActiveSequenceId`.
  it("activates on request, unpositioned", () => {
    useSequenceStore.getState().setSequences([mine], "seq-mine");
    useSequenceStore.getState().setCurrentBlockIndex(1);

    useSequenceStore.getState().addSequence(tour, { activate: true });

    expect(useSequenceStore.getState().activeSequenceId).toBe("seq-tour");
    expect(useSequenceStore.getState().currentBlockIndex).toBeNull();
  });

  it("leaves the active sequence and its position alone when not asked to activate", () => {
    useSequenceStore.getState().setSequences([mine], "seq-mine");
    useSequenceStore.getState().setCurrentBlockIndex(1);

    useSequenceStore.getState().addSequence(tour);

    expect(useSequenceStore.getState().activeSequenceId).toBe("seq-mine");
    expect(useSequenceStore.getState().currentBlockIndex).toBe(1);
  });

  it("never duplicates an id that is already present", () => {
    useSequenceStore.getState().setSequences([tour], "seq-tour");
    const before = useSequenceStore.getState().sequences;

    useSequenceStore.getState().addSequence({ ...tour, title: "Other" });

    expect(useSequenceStore.getState().sequences).toBe(before);
  });
});
