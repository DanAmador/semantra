// @vitest-environment jsdom
// Final review F2: a Capture's Group by copy is minted outside undo. The Block lives in the
// sequence store, which undo does not track, so a step that took only the copy would leave the
// Block naming a handle that resolves to nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { NamedQuery } from "@/entities/query/model/namedQuery";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
const { scheduleBlockStatsCapture } = vi.hoisted(() => ({ scheduleBlockStatsCapture: vi.fn() }));
vi.mock("@/features/scene/sequence/blockStatsCapture", () => ({ scheduleBlockStatsCapture }));
const { openPanel } = vi.hoisted(() => ({ openPanel: vi.fn() }));
vi.mock("@/features/scene/dock/panelCommands", () => ({ openPanel }));

const { __resetQueryHistoryForTest, undo } = await import("@/features/interaction/state/queryHistoryStore");
const { captureSceneBlock } = await import("./captureSceneBlock");
const { recaptureBlockFromScene } = await import("./blockRecapture");
const { setGroupColor, setLiveGrouping } = await import("@/entities/query/command/groupingCommands");
const { LIVE_GROUPING_ID } = await import("@/entities/query/model/groupingIds");
const { isFrozenCopy } = await import("@/entities/query/model/liveGrouping");
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { useSequenceStore } = await import("@/entities/query/store/sequenceStore");

/** Lets the undo history close its same-tick batch. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const notes: NamedQuery = {
  id: "q-notes",
  handle: "notes",
  label: "notes",
  origin: "user",
  producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
};

const copies = () => useNamedQueryStore.getState().queries.filter(isFrozenCopy);
const firstBlock = () => useSequenceStore.getState().sequences[0]!.blocks[0]!;

beforeEach(async () => {
  useSequenceStore.getState().clear();
  useNamedQueryStore.getState().clear();
  useNamedQueryStore.getState().upsert(notes);
  setLiveGrouping({ keys: [{ kind: "folder" }] });
  await settle();
  __resetQueryHistoryForTest();
  toast.mockClear();
});

afterEach(() => {
  __resetQueryHistoryForTest();
});

describe("a Capture's Group by copy is not an undo step (F2)", () => {
  it("Cmd+Z right after Capture has nothing to undo, and the copy and the Block's handle survive", async () => {
    captureSceneBlock();
    await settle();
    const [copy] = copies();
    expect(copy).toBeDefined();
    expect(await undo()).toBe(false);
    expect(toast).toHaveBeenCalledWith("Nothing to undo", expect.anything());
    expect(copies()).toEqual([copy]);
    expect(firstBlock().enables).toContain(copy!.handle);
  });

  it("Update block's refresh of the reused copy's colours is not a step either (F3)", async () => {
    captureSceneBlock();
    setGroupColor(LIVE_GROUPING_ID, "folder:src", "#123456");
    await settle();
    __resetQueryHistoryForTest();
    recaptureBlockFromScene(firstBlock().id);
    await settle();
    expect(copies()).toHaveLength(1);
    expect(copies()[0]!.producer).toMatchObject({ groupColors: { "folder:src": "#123456" } });
    expect(await undo()).toBe(false);
  });

  it("a change made just before Capture is still its own step", async () => {
    setGroupColor(LIVE_GROUPING_ID, "folder:src", "#654321");
    captureSceneBlock();
    await settle();
    expect(await undo()).toBe(true);
    expect(copies()).toHaveLength(1);
  });
});
