// @vitest-environment jsdom
// Ticket 123: the watcher that keeps an ordered Timeline's steps following the data (debounced after a
// structural change), and says once, in words, when a hand edit makes the Timeline manual.
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/features/scene/dock/panelCommands", () => ({ openPanel: vi.fn() }));
const { visitBlock } = vi.hoisted(() => ({ visitBlock: vi.fn() }));
vi.mock("@/features/scene/sequence/visitBlock", () => ({ visitBlock }));

const { __resetQueryHistoryForTest, undo } = await import("@/features/interaction/state/queryHistoryStore");
const { orderTimelineByField } = await import("./orderByField");
const { LIVE_TIMELINE_DEBOUNCE_MS, useLiveOrderedTimelines } = await import("./useLiveOrderedTimelines");
const { createGraphologyBrain } = await import("@/entities/brain/model/graphologyBrain");
const { useGraphStore } = await import("@/entities/brain/store/graphStore");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { useSequenceStore } = await import("@/entities/query/store/sequenceStore");
const { __setClockForTest, __resetClockForTest } = await import("@/shared/lib/deterministicClock");

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
let scheduled: Array<{ fn: () => void; delay: number }> = [];

beforeEach(async () => {
  scheduled = [];
  __setClockForTest({
    schedule: (fn, delay) => {
      scheduled.push({ fn, delay });
      return scheduled.length as never;
    },
    cancel: (handle) => {
      scheduled[(handle as unknown as number) - 1] = { fn: () => {}, delay: 0 };
    },
  });
  useSequenceStore.getState().clear();
  useNamedQueryStore.getState().clear();
  __resetQueryHistoryForTest();
  toast.mockClear();
  const brain = createGraphologyBrain();
  await brain.ingest({
    nodes: [1, 2, 3].map((created) => ({ id: `n${created}`, label: `N${created}`, type: "note", properties: { created } })),
    links: [],
  });
  useGraphStore.setState({ brain });
});

afterEach(() => {
  cleanup();
  __resetClockForTest();
  __resetQueryHistoryForTest();
});

describe("useLiveOrderedTimelines", () => {
  it("works the steps out again, debounced, when nodes with new values arrive", async () => {
    renderHook(() => useLiveOrderedTimelines());
    orderTimelineByField("created");
    await settle();
    scheduled = [];

    await useGraphStore.getState().brain.ingest({ nodes: [{ id: "n4", label: "N4", type: "note", properties: { created: 4 } }], links: [] });
    await waitFor(() => expect(scheduled.length).toBeGreaterThan(0));
    expect(scheduled.at(-1)!.delay).toBe(LIVE_TIMELINE_DEBOUNCE_MS);
    expect(useSequenceStore.getState().sequences[0]!.blocks).toHaveLength(3);

    scheduled.at(-1)!.fn();
    expect(useSequenceStore.getState().sequences[0]!.blocks.map((block) => block.label)).toEqual(["created 1", "created 2", "created 3", "created 4"]);
  });

  it("schedules nothing when no Timeline is ordered", async () => {
    renderHook(() => useLiveOrderedTimelines());
    useSequenceStore.getState().appendBlock({ id: "b1", enables: [] });
    scheduled = [];
    await useGraphStore.getState().brain.ingest({ nodes: [{ id: "n4", label: "N4", type: "note", properties: { created: 4 } }], links: [] });
    await settle();
    expect(scheduled).toEqual([]);
  });

  it("says once that the Timeline is manual after a step is edited, and Undo brings the order back", async () => {
    renderHook(() => useLiveOrderedTimelines());
    orderTimelineByField("created");
    await settle();
    toast.mockClear();

    useSequenceStore.getState().setBlockLabel(useSequenceStore.getState().sequences[0]!.blocks[0]!.id, "Start");
    await settle();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast.mock.calls[0]![0]).toMatch(/manual/i);
    expect(toast.mock.calls[0]![0]).not.toContain("—");

    // A second edit of an already manual Timeline says nothing more.
    useSequenceStore.getState().setBlockLabel(useSequenceStore.getState().sequences[0]!.blocks[1]!.id, "Next");
    expect(toast).toHaveBeenCalledTimes(1);

    toast.mockClear();
    await undo();
    expect(useSequenceStore.getState().sequences[0]!.order).toEqual({ orderBy: "created" });
  });

  it("does not say it when the whole Timeline goes", async () => {
    renderHook(() => useLiveOrderedTimelines());
    orderTimelineByField("created");
    await settle();
    toast.mockClear();
    await undo();
    expect(toast.mock.calls.filter(([message]) => /manual/i.test(String(message)))).toEqual([]);
  });

  it("a capture into an ordered Timeline makes it manual, says so once, and no refresh deletes the captured step (review finding 1)", async () => {
    renderHook(() => useLiveOrderedTimelines());
    orderTimelineByField("created");
    await settle();
    const made = useSequenceStore.getState().sequences[0]!;
    useSequenceStore.setState({ currentBlockIndex: 0 });
    toast.mockClear();

    useSequenceStore.getState().appendBlock({ id: "captured", enables: [] });
    await settle();
    expect(useSequenceStore.getState().sequences[0]!.order).toBeUndefined();
    expect(toast.mock.calls.filter(([message]) => /manual/i.test(String(message)))).toHaveLength(1);

    // New data and a refresh: the captured step stays.
    await useGraphStore.getState().brain.ingest({ nodes: [{ id: "n4", label: "N4", type: "note", properties: { created: 4 } }], links: [] });
    await settle();
    for (const { fn } of scheduled) fn();
    expect(useSequenceStore.getState().sequences[0]!.blocks.map((block) => block.id)).toEqual([made.blocks[0]!.id, "captured", ...made.blocks.slice(1).map((block) => block.id)]);

    // Undo takes the capture back and the order with it, which follows the data again (n4's step).
    expect(await undo()).toBe(true);
    await settle();
    const back = useSequenceStore.getState().sequences[0]!;
    expect(back.order).toEqual(made.order);
    expect(back.blocks.slice(0, 3)).toEqual(made.blocks);
    expect(back.blocks.map((block) => block.label)).toEqual(["created 1", "created 2", "created 3", "created 4"]);
  });

  it("does not refresh for a hide: stepping only toggles nodes' active", async () => {
    renderHook(() => useLiveOrderedTimelines());
    orderTimelineByField("created");
    await settle();
    scheduled = [];
    const { brain } = useGraphStore.getState();
    brain.mutate.updateEachNode((_id, attrs) => ({ ...attrs, active: false }), { attributes: ["active"] });
    brain.mutate.updateEachNode((_id, attrs) => ({ ...attrs, active: true }), { attributes: ["active"] });
    await settle();
    expect(scheduled).toEqual([]);
  });

  it("works the steps out again when a node's properties are edited in place, and not for paint (review finding 7)", async () => {
    renderHook(() => useLiveOrderedTimelines());
    orderTimelineByField("created");
    await settle();
    scheduled = [];
    const { brain } = useGraphStore.getState();

    brain.mutate.updateNode("n1", { isHighlighted: true });
    await settle();
    expect(scheduled).toEqual([]);

    brain.mutate.updateNode("n3", { properties: { created: 7 } });
    await settle();
    expect(scheduled.length).toBeGreaterThan(0);
    scheduled.at(-1)!.fn();
    expect(useSequenceStore.getState().sequences[0]!.blocks.map((block) => block.label)).toEqual(["created 1", "created 2", "created 7"]);
  });
});
