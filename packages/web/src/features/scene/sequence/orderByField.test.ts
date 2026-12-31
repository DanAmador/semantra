// @vitest-environment jsdom
// Order by <field> with no planner (ticket 120): a Timeline with a step per value, bucketed past 12,
// the Panel opened, and Undo taking the whole Timeline away. Ticket 123: the Timeline keeps its order, so
// its steps follow the data (the current step kept by value), and Undo and Redo are the history's.
import { readObsidianIndex } from "@semantra/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const { openPanel } = vi.hoisted(() => ({ openPanel: vi.fn() }));
vi.mock("@/features/scene/dock/panelCommands", () => ({ openPanel }));

const { visitBlock } = vi.hoisted(() => ({ visitBlock: vi.fn() }));
vi.mock("@/features/scene/sequence/visitBlock", () => ({ visitBlock }));

const { __resetQueryHistoryForTest, redo, undo } = await import("@/features/interaction/state/queryHistoryStore");
const { orderTimelineByField, orderableFields, refreshOrderedTimelines, setOrderMode, stopOrdering } = await import("./orderByField");
const { applyEffectors, resolveSource } = await import("@/features/scene/derivation/pipelineResolver");
// Boot-time registration, as main.tsx does it: the vault below comes in through the real import.
await import("@/entities/query/lib/connectors");
const { importVaultBundle } = await import("@/features/obsidian-connector/obsidianDataset");
const { createGraphologyBrain } = await import("@/entities/brain/model/graphologyBrain");
const { useGraphStore } = await import("@/entities/brain/store/graphStore");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { useSequenceStore } = await import("@/entities/query/store/sequenceStore");
const { liveGroupingLine, setLiveGrouping } = await import("@/entities/query/command/groupingCommands");
const { computeGroupingMembership } = await import("@/features/scene/derivation/groupings/groupingMembership");
const { groupingGraphInputOf } = await import("@/features/scene/derivation/groupings/brainGroupingInput");

/** Lets the undo history close its same-tick batch. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const nodesOf = (from: number, count: number) =>
  Array.from({ length: count }, (_, offset) => {
    const index = from + offset;
    return {
      id: `n${index}`,
      label: `Note ${index}`,
      type: index % 2 === 0 ? "note" : "image",
      properties: { created: index + 1, ...(index % 2 === 0 ? { tag: `t${index}` } : {}), empty: "" },
    };
  });

const load = async (count: number) => {
  const brain = createGraphologyBrain();
  await brain.ingest({ nodes: nodesOf(0, count), links: [] });
  useGraphStore.setState({ brain });
};

const hideQueries = () => useNamedQueryStore.getState().queries.filter((query) => query.action === "hide");

const timelines = () => useSequenceStore.getState().sequences;

beforeEach(async () => {
  useSequenceStore.getState().clear();
  useNamedQueryStore.getState().clear();
  __resetQueryHistoryForTest();
  openPanel.mockClear();
  toast.mockClear();
  visitBlock.mockReset();
  await load(5);
});

afterEach(() => __resetQueryHistoryForTest());

describe("orderableFields", () => {
  it("lists the fields some node has a value for, and only those", () => {
    expect(orderableFields()).toEqual([
      { field: "created", distinct: 5 },
      { field: "tag", distinct: 3 },
    ]);
    expect(orderableFields("image")).toEqual([{ field: "created", distinct: 2 }]);
  });

  it("sorts dates, then numbers, then the rest, and leaves out id fields (ticket 365)", async () => {
    const brain = createGraphologyBrain();
    await brain.ingest({
      nodes: [
        { id: "n1", label: "One", type: "note", properties: { uid: "id-1", kind: "alpha", score: 10, published: "2026-01-01" } },
        { id: "n2", label: "Two", type: "note", properties: { uid: "id-2", kind: "beta", score: 20, published: "2026-01-01" } },
        { id: "n3", label: "Three", type: "note", properties: { uid: "id-3", kind: "gamma", score: 30, published: "2026-02-01" } },
        { id: "n4", label: "Four", type: "note", properties: { uid: "id-4", kind: "alpha", score: 40, published: "2026-02-01" } },
      ],
      links: [],
    });
    useGraphStore.setState({ brain });

    // Even though score (4) and kind (3) have more distinct values than published (2),
    // dates lead, then numbers, then the rest; uid (4 distinct strings on 4 nodes) is hidden.
    expect(orderableFields().map((entry) => entry.field)).toEqual(["published", "score", "kind"]);
    // Typed `order by` still takes any field, including ids.
    expect(orderableFields(undefined, { includeIds: true }).map((entry) => entry.field)).toEqual([
      "published",
      "score",
      "kind",
      "uid",
    ]);
  });

  it("treats epoch timestamps as dates ahead of plain numbers", async () => {
    const brain = createGraphologyBrain();
    await brain.ingest({
      nodes: [
        { id: "n1", label: "One", type: "note", properties: { modified: 1735689600000, count: 1 } },
        { id: "n2", label: "Two", type: "note", properties: { modified: 1735689600000, count: 2 } },
        { id: "n3", label: "Three", type: "note", properties: { modified: 1738368000000, count: 3 } },
      ],
      links: [],
    });
    useGraphStore.setState({ brain });

    expect(orderableFields().map((entry) => entry.field)).toEqual(["modified", "count"]);
  });

  it("lists a vault's created with the dates when only some notes write it, and steps it by calendar (ticket 365)", async () => {
    // The real reader and the real import: core gives `created` as the file's epoch time, or as the note's own text.
    const files = [
      { path: "notes/a.md", text: "---\ncreated: 2026-01-05\n---\none", created: Date.UTC(2026, 5, 1) },
      { path: "notes/b.md", text: "one two", created: Date.UTC(2026, 0, 5, 9) },
      { path: "notes/c.md", text: "one two three", created: Date.UTC(2026, 1, 10) },
      { path: "notes/d.md", text: "---\ncreated: 2026-03-20\n---\none two three four", created: Date.UTC(2026, 5, 1) },
    ].map((file) => ({ ...file, modified: Date.UTC(2026, 6, 1), size: file.text.length }));
    useGraphStore.setState({ brain: createGraphologyBrain() });
    await importVaultBundle(
      readObsidianIndex({ name: "V", notes: files.map((file) => ({ ...file, refs: [], tags: [] })) }),
      undefined,
      { reveal: false },
    );
    await vi.waitFor(() => expect(orderableFields().map((entry) => entry.field)).toContain("words"));
    const { brain } = useGraphStore.getState();
    const forms = new Set<string>();
    brain.graph.forEachNode((_id, attrs) => {
      if (attrs.properties?.created != null) forms.add(typeof attrs.properties.created);
    });
    expect(forms).toEqual(new Set(["string", "number"]));

    const fields = orderableFields().map((entry) => entry.field);
    expect(fields.slice(0, 2).sort()).toEqual(["created", "modified"]);
    expect(fields.indexOf("words")).toBeGreaterThan(1);

    expect(orderTimelineByField("created")).toEqual({ ok: true, steps: 3 });
    expect(timelines()[0]!.blocks.map((block) => block.label)).toEqual(["5 Jan 2026", "10 Feb 2026", "20 Mar 2026"]);
    // What each step's real hide query hides: the later notes only, in both forms.
    const hidden = hideQueries().map(({ producer }) => {
      if (producer.kind !== "pipeline") throw new Error("a step's hide is a pipeline");
      return [...applyEffectors(brain, resolveSource(brain, producer.source), producer.effectors).nodes].length;
    });
    expect(hidden).toEqual([2, 1, 0]);
  });
});

describe("stopOrdering (ticket 365)", () => {
  it("takes the order off in one undo step and removes an order-only grouping", async () => {
    orderTimelineByField("created");
    await settle();
    const made = timelines()[0]!;
    expect(hideQueries()).toHaveLength(5);
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)?.producer.keys).toEqual([{ kind: "order", field: "created" }]);

    expect(stopOrdering()).toBe(true);
    await settle();
    expect(timelines()).toEqual([]);
    expect(hideQueries()).toEqual([]);
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)).toBeNull();

    expect(await undo()).toBe(true);
    expect(timelines()).toEqual([made]);
    expect(hideQueries()).toHaveLength(5);
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)?.producer.keys).toEqual([{ kind: "order", field: "created" }]);

    expect(await redo()).toBe(true);
    expect(timelines()).toEqual([]);
    expect(hideQueries()).toEqual([]);
    expect(liveGroupingLine(useNamedQueryStore.getState().queries)).toBeNull();
  });

  it("keeps the grouping that was there before the order, and one undo brings the order back", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    await settle();
    orderTimelineByField("created");
    await settle();
    const live = () => liveGroupingLine(useNamedQueryStore.getState().queries)!;
    expect(live().producer.keys).toEqual([{ kind: "order", field: "created" }, { kind: "algorithm", algorithm: "louvain" }]);

    expect(stopOrdering()).toBe(true);
    await settle();
    expect(timelines()).toEqual([]);
    expect(hideQueries()).toEqual([]);
    expect(live().producer.keys).toEqual([{ kind: "algorithm", algorithm: "louvain" }]);
    expect(live().label).toBe("group by communities");

    expect(await undo()).toBe(true);
    expect(timelines()).toHaveLength(1);
    expect(live().producer.keys).toEqual([{ kind: "order", field: "created" }, { kind: "algorithm", algorithm: "louvain" }]);
  });

  it("leaves no order on after two in a row, and one undo brings both back with the same one active", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    await settle();
    orderTimelineByField("created");
    await settle();
    orderTimelineByField("tag");
    await settle();
    const live = () => liveGroupingLine(useNamedQueryStore.getState().queries)!;
    // The Timeline Panel lets a person go back to the first one, so the active one need not be the last made.
    for (const active of timelines().map((sequence) => sequence.id).reverse()) {
      useSequenceStore.getState().setActiveSequenceId(active);
      const hides = hideQueries().length;

      expect(stopOrdering()).toBe(true);
      await settle();
      expect(timelines()).toEqual([]);
      expect(useSequenceStore.getState().activeSequenceId).toBeUndefined();
      expect(hideQueries()).toEqual([]);
      expect(live().producer.keys).toEqual([{ kind: "algorithm", algorithm: "louvain" }]);

      expect(await undo()).toBe(true);
      expect(timelines()).toHaveLength(2);
      expect(useSequenceStore.getState().activeSequenceId).toBe(active);
      expect(hideQueries()).toHaveLength(hides);
      expect(live().producer.keys[0]).toEqual({ kind: "order", field: "tag" });
    }
  });

  it("keeps a Timeline made by hand", async () => {
    const byHand = { id: "mine", title: "Mine", blocks: [{ id: "b", enables: [] }] };
    useSequenceStore.getState().addSequence(byHand, { activate: true });
    orderTimelineByField("created");
    expect(stopOrdering()).toBe(true);
    expect(timelines()).toEqual([byHand]);
  });

  it("returns false and changes nothing when no order is active", () => {
    expect(stopOrdering()).toBe(false);
    expect(timelines()).toEqual([]);
  });
});

describe("orderTimelineByField", () => {
  it("makes a Timeline with one step per value, smallest first, and opens the Panel", () => {
    expect(orderTimelineByField("created")).toEqual({ ok: true, steps: 5 });
    const [timeline] = timelines();
    expect(timeline!.title).toBe("By created");
    expect(timeline!.blocks.map((block) => block.label)).toEqual(["created 1", "created 2", "created 3", "created 4", "created 5"]);
    expect(useSequenceStore.getState().activeSequenceId).toBe(timeline!.id);
    expect(openPanel).toHaveBeenCalledWith("timeline", { unfold: false });
  });

  it("buckets past 12 values", async () => {
    await load(100);
    expect(orderTimelineByField("created")).toEqual({ ok: true, steps: 12 });
    expect(timelines()[0]!.blocks).toHaveLength(12);
    expect(timelines()[0]!.blocks[0]!.label).toBe("created up to 9");
  });

  it("orders only the nodes of a kind when one is given", () => {
    expect(orderTimelineByField("tag", "note")).toEqual({ ok: true, steps: 3 });
    expect(timelines()[0]!.title).toBe("note by tag");
    expect(orderTimelineByField("tag", "image")).toMatchObject({ ok: false });
  });

  it("answers a field with no values in words and makes nothing", () => {
    expect(orderTimelineByField("colour")).toEqual({
      ok: false,
      message: "No node in the Scene has a value for colour, so there is nothing to order by.",
    });
    expect(orderTimelineByField("empty").ok).toBe(false);
    expect(timelines()).toEqual([]);
    expect(openPanel).not.toHaveBeenCalled();
  });

  it("Undo takes the whole Timeline away, Redo brings it back, and no marker row is left", async () => {
    orderTimelineByField("created");
    await settle();
    const made = timelines()[0]!;
    expect(hideQueries()).toHaveLength(5);
    expect(useNamedQueryStore.getState().queries.some((query) => query.label === "Order by created")).toBe(false);

    expect(await undo()).toBe(true);
    expect(timelines()).toEqual([]);
    expect(useNamedQueryStore.getState().queries).toEqual([]);
    expect(await undo()).toBe(false);

    expect(await redo()).toBe(true);
    expect(timelines()).toEqual([made]);
    expect(hideQueries().map((query) => query.id)).toEqual(made.blocks.map((_, index) => `${made.id}:hide:${index}`));
    expect(hideQueries().every((query) => query.enabled === false)).toBe(true);
    expect(useSequenceStore.getState().activeSequenceId).toBe(made.id);
  });

  it("divides the Scene by the steps, the old keys after, and one Undo takes both back (ticket 128)", async () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    await settle();
    const live = () => liveGroupingLine(useNamedQueryStore.getState().queries)!;

    orderTimelineByField("created");
    await settle();
    expect(live().label).toBe("group by created in steps then communities");
    expect(live().producer).toMatchObject({ keys: [{ kind: "order", field: "created" }, { kind: "algorithm", algorithm: "louvain" }], arrange: true, outline: true });
    const made = timelines()[0]!;

    expect(await undo()).toBe(true);
    expect(timelines()).toEqual([]);
    expect(live().producer.keys).toEqual([{ kind: "algorithm", algorithm: "louvain" }]);
    expect(live().label).toBe("group by communities");

    expect(await redo()).toBe(true);
    expect(timelines()).toEqual([made]);
    expect(live().producer.keys).toEqual([{ kind: "order", field: "created" }, { kind: "algorithm", algorithm: "louvain" }]);
  });

  it("a second order replaces the first order key, and takes the order's kind as the scope", async () => {
    orderTimelineByField("created");
    orderTimelineByField("tag", "note");
    const live = liveGroupingLine(useNamedQueryStore.getState().queries)!;
    expect(live.producer.keys).toEqual([{ kind: "order", field: "tag" }]);
    expect(live.producer.scope).toEqual({ kind: "byKind", nodeKind: "note" });
  });

  it("two orderings are two Timelines, and Undo takes the last one only", async () => {
    orderTimelineByField("created");
    await settle();
    orderTimelineByField("tag");
    await settle();
    await undo();
    expect(timelines().map((timeline) => timeline.title)).toEqual(["By created"]);
  });
});

describe("an ordered Timeline stays live (ticket 123)", () => {
  const addNodes = async (from: number, count: number) => {
    await useGraphStore.getState().brain.ingest({ nodes: nodesOf(from, count), links: [] });
  };
  const labels = () => timelines()[0]!.blocks.map((block) => block.label);

  it("keeps its order, so new values land in the right step and the current step stays by its value", async () => {
    orderTimelineByField("created");
    await settle();
    const before = timelines()[0]!;
    expect(before.order).toEqual({ orderBy: "created" });
    // Standing on "created 3" (index 2).
    useSequenceStore.setState({ currentBlockIndex: 2 });

    // A value below every other, and two above: "3" is now the fourth step.
    await useGraphStore.getState().brain.ingest({
      nodes: [
        { id: "low", label: "Low", type: "note", properties: { created: 0 } },
        { id: "high", label: "High", type: "note", properties: { created: 9 } },
        { id: "higher", label: "Higher", type: "note", properties: { created: 10 } },
      ],
      links: [],
    });
    refreshOrderedTimelines();

    expect(labels()).toEqual(["created 0", "created 1", "created 2", "created 3", "created 4", "created 5", "created 9", "created 10"]);
    expect(hideQueries()).toHaveLength(8);
    expect(hideQueries().map((query) => (query.producer.kind === "pipeline" ? query.producer.effectors[0] : null))).toEqual(
      ["0", "1", "2", "3", "4", "5", "9", "10"].map((value) => ({ kind: "filter", attr: "created", op: ">", value })),
    );
    // The first five steps keep their queries; each block enables its own.
    const handles = new Map(useNamedQueryStore.getState().queries.map((query) => [query.id, query.handle]));
    expect(timelines()[0]!.blocks.map((block) => block.enables[0])).toEqual(
      timelines()[0]!.blocks.map((_, index) => handles.get(`${before.id}:hide:${index}`)),
    );
    expect(timelines()[0]!.blocks.slice(0, 5).map((block) => block.enables[0])).toEqual(before.blocks.map((block) => block.enables[0]));
    expect(visitBlock).toHaveBeenCalledTimes(1);
    expect(visitBlock.mock.calls[0]![1]).toBe(3);
  });

  it("drops steps when values go, and does not touch anything while the steps are the same", async () => {
    orderTimelineByField("created");
    await settle();
    const before = useNamedQueryStore.getState().queries;
    refreshOrderedTimelines();
    expect(useNamedQueryStore.getState().queries).toBe(before);
    expect(visitBlock).not.toHaveBeenCalled();

    useGraphStore.getState().brain.mutate.dropNode("n4");
    refreshOrderedTimelines();
    expect(labels()).toEqual(["created 1", "created 2", "created 3", "created 4"]);
    expect(hideQueries()).toHaveLength(4);
  });

  it("is not a step in the history", async () => {
    orderTimelineByField("created");
    await settle();
    await addNodes(5, 2);
    refreshOrderedTimelines();
    await settle();
    expect(await undo()).toBe(true);
    // The one step is the Timeline's making; Undo took all of it.
    expect(timelines()).toEqual([]);
    expect(useNamedQueryStore.getState().queries).toEqual([]);
  });

  it("follows only the nodes of its kind", async () => {
    orderTimelineByField("tag", "note");
    await settle();
    expect(timelines()[0]!.order).toEqual({ orderBy: "tag", scope: { kind: "byKind", nodeKind: "note" } });
    await useGraphStore.getState().brain.ingest({
      nodes: [
        { id: "img", label: "Img", type: "image", properties: { tag: "zzz" } },
        { id: "note", label: "Note", type: "note", properties: { tag: "t99" } },
      ],
      links: [],
    });
    refreshOrderedTimelines();
    expect(labels()).toEqual(["tag t0", "tag t2", "tag t4", "tag t99"]);
  });

  it("editing a step drops the order, and Undo brings it back", async () => {
    orderTimelineByField("created");
    await settle();
    const { blocks } = timelines()[0]!;
    useSequenceStore.getState().setBlockLabel(blocks[0]!.id, "First");
    await settle();
    expect(timelines()[0]!.order).toBeUndefined();

    // Manual now: the data no longer moves its steps.
    await addNodes(5, 2);
    refreshOrderedTimelines();
    expect(timelines()[0]!.blocks).toHaveLength(5);

    expect(await undo()).toBe(true);
    expect(timelines()[0]!.order).toEqual({ orderBy: "created" });
    expect(timelines()).toHaveLength(1);
    expect(await redo()).toBe(true);
    expect(timelines()[0]!.order).toBeUndefined();
  });

  it("Undo and Redo of a recapture bring back exactly the steps before and after it (review finding 3)", async () => {
    orderTimelineByField("created");
    await settle();
    const made = timelines()[0]!;
    useSequenceStore.getState().recaptureBlock(made.blocks[2]!.id, ["something-else"]);
    await settle();
    const recaptured = timelines()[0]!;
    expect(recaptured.order).toBeUndefined();

    expect(await undo()).toBe(true);
    expect(timelines()[0]).toEqual(made);
    expect(await redo()).toBe(true);
    expect(timelines()[0]).toEqual(recaptured);
  });

  it("Redo of a rename brings the rename back, not only the drop of the order (review finding 3)", async () => {
    orderTimelineByField("created");
    await settle();
    const made = timelines()[0]!;
    useSequenceStore.getState().setBlockLabel(made.blocks[0]!.id, "First");
    await settle();

    expect(await undo()).toBe(true);
    expect(timelines()[0]).toEqual(made);
    expect(await redo()).toBe(true);
    expect(timelines()[0]!.order).toBeUndefined();
    expect(timelines()[0]!.blocks[0]!.label).toBe("First");
  });

  it("Undo of a hand edit keeps the step the Panel stands on", async () => {
    orderTimelineByField("created");
    await settle();
    useSequenceStore.setState({ currentBlockIndex: 3 });
    useSequenceStore.getState().setBlockLabel(timelines()[0]!.blocks[1]!.id, "Second");
    await settle();
    expect(await undo()).toBe(true);
    expect(useSequenceStore.getState().currentBlockIndex).toBe(3);
  });

  it("a refresh rebuilds a step whose enables are not its hides, though its value and label are the same", async () => {
    orderTimelineByField("created");
    await settle();
    const made = timelines()[0]!;
    useSequenceStore.getState().recaptureBlock(made.blocks[2]!.id, ["something-else"]);
    useSequenceStore.getState().setSequenceOrder(made.id, made.order);
    refreshOrderedTimelines();
    expect(timelines()[0]!.blocks).toEqual(made.blocks);
  });

  it.each([
    ["moving a step", (id: string) => useSequenceStore.getState().moveBlock(id, "right")],
    ["recapturing a step", (id: string) => useSequenceStore.getState().recaptureBlock(id, [])],
    ["deleting a step", (id: string) => useSequenceStore.getState().removeBlock(id)],
  ])("%s drops the order too", (_name, edit) => {
    orderTimelineByField("created");
    edit(timelines()[0]!.blocks[0]!.id);
    expect(timelines()[0]!.order).toBeUndefined();
  });
});

describe("a step can show only its own slice (ticket 124)", () => {
  const timeline = () => timelines()[0]!;
  const handleIds = () => new Map(useNamedQueryStore.getState().queries.map((query) => [query.handle, query]));

  /** The nodes a step shows: the Scene less what the hide queries its Block enables hide. */
  const shownAt = (index: number): string[] => {
    const { brain } = useGraphStore.getState();
    const byHandle = handleIds();
    const hidden = new Set<string>();
    for (const handle of timeline().blocks[index]!.enables) {
      const producer = byHandle.get(handle)!.producer;
      if (producer.kind !== "pipeline") throw new Error("a step's hide is a pipeline");
      for (const id of applyEffectors(brain, resolveSource(brain, producer.source), producer.effectors).nodes) hidden.add(id);
    }
    const shown: string[] = [];
    brain.graph.forEachNode((id) => {
      if (!hidden.has(id)) shown.push(id);
    });
    return shown.sort();
  };

  it("Grow is the default and shows everything up to the step's value", () => {
    orderTimelineByField("created");
    expect(timeline().order).toEqual({ orderBy: "created" });
    expect(timeline().blocks.map((block) => block.enables.length)).toEqual([1, 1, 1, 1, 1]);
    expect(shownAt(0)).toEqual(["n0"]);
    expect(shownAt(2)).toEqual(["n0", "n1", "n2"]);
  });

  it("One step shows only the nodes inside the step, with a second hide below each step past the first", async () => {
    orderTimelineByField("created");
    await settle();
    setOrderMode(timeline().id, "slice");
    expect(timeline().order).toEqual({ orderBy: "created", mode: "slice" });
    expect(timeline().blocks.map((block) => block.enables.length)).toEqual([1, 2, 2, 2, 2]);
    expect(hideQueries()).toHaveLength(9);
    expect([0, 1, 2, 3, 4].map(shownAt)).toEqual([["n0"], ["n1"], ["n2"], ["n3"], ["n4"]]);
    const below = hideQueries().find((query) => query.id === `${timeline().id}:hide:below:2`)!;
    expect(below.producer).toMatchObject({ effectors: [{ kind: "filter", attr: "created", op: "<=", value: "2" }] });
  });

  it("steps in both modes with [ and ] (each Block enables the same way), and back to Grow restores the growth", async () => {
    orderTimelineByField("created");
    await settle();
    setOrderMode(timeline().id, "slice");
    setOrderMode(timeline().id, "grow");
    expect(timeline().order).toEqual({ orderBy: "created" });
    expect(timeline().blocks.map((block) => block.enables.length)).toEqual([1, 1, 1, 1, 1]);
    expect(hideQueries()).toHaveLength(5);
    expect([0, 2, 4].map(shownAt)).toEqual([["n0"], ["n0", "n1", "n2"], ["n0", "n1", "n2", "n3", "n4"]]);
  });

  it("keeps the current step and the queries it had on when the mode switches", async () => {
    orderTimelineByField("created");
    await settle();
    useSequenceStore.setState({ currentBlockIndex: 2 });
    const current = useNamedQueryStore.getState().queries.find((query) => query.id === `${timeline().id}:hide:2`)!;
    useNamedQueryStore.getState().setEnabled(current.id, true);
    visitBlock.mockClear();

    setOrderMode(timeline().id, "slice");
    expect(visitBlock).toHaveBeenCalledTimes(1);
    expect(visitBlock.mock.calls[0]![1]).toBe(2);
    const enabled = hideQueries().filter((query) => query.enabled).map((query) => query.id);
    expect(enabled.sort()).toEqual([`${timeline().id}:hide:2`, `${timeline().id}:hide:below:2`]);
  });

  it("a switch to the mode it is in changes nothing, and an unordered Timeline has no mode", async () => {
    orderTimelineByField("created");
    await settle();
    const queries = useNamedQueryStore.getState().queries;
    setOrderMode(timeline().id, "grow");
    expect(useNamedQueryStore.getState().queries).toBe(queries);
    useSequenceStore.getState().setSequenceOrder(timeline().id, undefined);
    setOrderMode(timeline().id, "slice");
    expect(timeline().order).toBeUndefined();
  });

  it("follows the data in One step mode: new values land in a step with its slice", async () => {
    orderTimelineByField("created");
    await settle();
    setOrderMode(timeline().id, "slice");
    await useGraphStore.getState().brain.ingest({
      nodes: [{ id: "mid", label: "Mid", type: "note", properties: { created: 2.5 } }],
      links: [],
    });
    refreshOrderedTimelines();
    expect(timeline().blocks.map((block) => block.label)).toEqual(["created 1", "created 2", "created 2.5", "created 3", "created 4", "created 5"]);
    expect(timeline().blocks.map((block) => block.enables.length)).toEqual([1, 2, 2, 2, 2, 2]);
    expect(hideQueries()).toHaveLength(11);
    expect([2, 3].map(shownAt)).toEqual([["mid"], ["n2"]]);
    // Nothing to write the second time.
    const queries = useNamedQueryStore.getState().queries;
    refreshOrderedTimelines();
    expect(useNamedQueryStore.getState().queries).toBe(queries);
  });

  it("is one step in the history: Undo goes back to Grow, Redo to One step", async () => {
    orderTimelineByField("created");
    await settle();
    const grow = timeline();
    setOrderMode(timeline().id, "slice");
    await settle();
    const slice = timeline();

    expect(await undo()).toBe(true);
    expect(timeline()).toEqual(grow);
    expect(hideQueries()).toHaveLength(5);
    expect(shownAt(2)).toEqual(["n0", "n1", "n2"]);

    expect(await redo()).toBe(true);
    expect(timeline()).toEqual(slice);
    expect(hideQueries()).toHaveLength(9);
    expect(shownAt(2)).toEqual(["n2"]);

    // Two Undos: the switch, then the Timeline's making.
    expect(await undo()).toBe(true);
    expect(await undo()).toBe(true);
    expect(timelines()).toEqual([]);
    expect(useNamedQueryStore.getState().queries.filter((query) => query.action === "hide")).toEqual([]);
  });

  it("Undo of editing a One step Timeline by hand brings its order back with the mode", async () => {
    orderTimelineByField("created");
    await settle();
    setOrderMode(timeline().id, "slice");
    await settle();
    useSequenceStore.getState().setBlockLabel(timeline().blocks[0]!.id, "First");
    await settle();
    expect(timeline().order).toBeUndefined();
    expect(await undo()).toBe(true);
    expect(timeline().order).toEqual({ orderBy: "created", mode: "slice" });
    expect(timeline().blocks.map((block) => block.enables.length)).toEqual([1, 2, 2, 2, 2]);
  });
});

describe("the filter, the steps and the Groups read a field one way (review finding 5)", () => {
  // A vault note keeps `Type: Meeting Note` as `properties.type` while its kind (top-level `type`) is
  // `meeting_note`; folder and tag nodes have no `type` property at all.
  const vault = async () => {
    const brain = createGraphologyBrain();
    await brain.ingest({
      nodes: [
        { id: "meeting", label: "Standup", type: "meeting_note", properties: { type: "Meeting Note" } },
        { id: "meeting2", label: "Retro", type: "meeting_note", properties: { type: "Meeting Note" } },
        { id: "daily", label: "Monday", type: "daily_note", properties: { type: "Zettel" } },
        { id: "folder", label: "Inbox", type: "folder", properties: {} },
        { id: "tag", label: "#idea", type: "tag", properties: {} },
      ],
      links: [],
    });
    useGraphStore.setState({ brain });
  };

  /** The label of the Block whose hides first leave each node showing, the way the hide queries filter. */
  const firstShown = (): Map<string, string> => {
    const { brain } = useGraphStore.getState();
    const byHandle = new Map(useNamedQueryStore.getState().queries.map((query) => [query.handle, query]));
    const shown = new Map<string, string>();
    for (const block of timelines()[0]!.blocks) {
      const hidden = new Set<string>();
      for (const handle of block.enables) {
        const producer = byHandle.get(handle)!.producer;
        if (producer.kind !== "pipeline") throw new Error("a step's hide is a pipeline");
        for (const id of applyEffectors(brain, resolveSource(brain, producer.source), producer.effectors).nodes) hidden.add(id);
      }
      brain.graph.forEachNode((id) => {
        if (!hidden.has(id) && !shown.has(id)) shown.set(id, block.label!);
      });
    }
    return shown;
  };

  it("orders by the value the filter reads, and puts each node in the Group of the step that first shows it", async () => {
    await vault();
    expect(orderableFields()).toEqual([{ field: "type", distinct: 4 }]);
    orderTimelineByField("type");
    expect(timelines()[0]!.blocks.map((block) => block.label)).toEqual(["type daily_note", "type folder", "type meeting_note", "type tag"]);

    const { groups, membership } = computeGroupingMembership(groupingGraphInputOf(useGraphStore.getState().brain), [{ kind: "order", field: "type" }]);
    const labelById = new Map(groups.map((group) => [group.id, group.label]));
    const grouped = new Map([...membership].map(([id, path]) => [id, labelById.get(path[0]!)!]));
    expect(grouped).toEqual(firstShown());
    expect(grouped.get("meeting")).toBe("type meeting_note");
    expect(grouped.get("folder")).toBe("type folder");
  });
});
