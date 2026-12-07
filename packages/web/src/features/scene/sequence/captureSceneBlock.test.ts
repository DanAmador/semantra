import { beforeEach, describe, expect, it, vi } from "vitest";

import { freezeLiveGrouping, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { isFrozenCopy } from "@/entities/query/model/liveGrouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

const { scheduleBlockStatsCapture } = vi.hoisted(() => ({ scheduleBlockStatsCapture: vi.fn() }));
vi.mock("@/features/scene/sequence/blockStatsCapture", () => ({ scheduleBlockStatsCapture }));
const { openPanel } = vi.hoisted(() => ({ openPanel: vi.fn() }));
vi.mock("@/features/scene/dock/panelCommands", () => ({ openPanel }));

const queries: NamedQuery[] = [
  { id: "q1", handle: "seed", label: "Seed query", origin: "user", producer: { kind: "remote" } } as NamedQuery,
  // The newest user query: Capture names the new block after it.
  { id: "q2", handle: "path", label: "Rome to Paris", origin: "user", producer: { kind: "remote" } } as NamedQuery,
];

const { captureSceneBlock, hasCapturableQueries } = await import("./captureSceneBlock");

const copies = () => useNamedQueryStore.getState().queries.filter(isFrozenCopy);
const firstBlock = () => useSequenceStore.getState().sequences[0]!.blocks[0]!;

describe("captureSceneBlock", () => {
  beforeEach(() => {
    useSequenceStore.getState().clear();
    useNamedQueryStore.getState().clear();
    useNamedQueryStore.getState().upsertMany(queries);
    scheduleBlockStatsCapture.mockClear();
    openPanel.mockClear();
  });

  it("opens the Timeline Panel with the first step, and not again with the next (scene-ux R11)", () => {
    captureSceneBlock();
    expect(openPanel).toHaveBeenCalledTimes(1);
    expect(openPanel).toHaveBeenCalledWith("timeline", { unfold: false });
    captureSceneBlock();
    expect(useSequenceStore.getState().sequences[0]!.blocks).toHaveLength(2);
    expect(openPanel).toHaveBeenCalledTimes(1);
  });

  it("captures the enabled query set into a new sequence, named after the newest query", () => {
    captureSceneBlock();
    const state = useSequenceStore.getState();
    expect(state.sequences).toHaveLength(1);
    expect(state.sequences[0]!.blocks[0]!.enables).toEqual(["seed", "path"]);
    expect(state.sequences[0]!.blocks[0]!.label).toBe("Rome to Paris");
    expect(state.currentBlockIndex).toBe(0);
    expect(scheduleBlockStatsCapture).toHaveBeenCalledTimes(1);
  });

  it("has nothing to capture without a query the person made", () => {
    expect(hasCapturableQueries([])).toBe(false);
    expect(hasCapturableQueries(queries)).toBe(true);
  });

  describe("with the live Group by (scene-chrome CR8)", () => {
    it("records the Group by as its frozen copy's handle, never the live line's", () => {
      setLiveGrouping({ keys: [{ kind: "folder" }] });
      captureSceneBlock();
      const [copy] = copies();
      expect(copies()).toHaveLength(1);
      expect(firstBlock().enables).toEqual(["seed", "path", copy!.handle]);
      expect(firstBlock().enables).not.toContain("groupby");
      expect(useNamedQueryStore.getState().queries.some((query) => query.id === LIVE_GROUPING_ID)).toBe(true);
    });

    it("does not name the copy after the Block: the label stays the newest query's", () => {
      setLiveGrouping({ keys: [{ kind: "folder" }] });
      captureSceneBlock();
      expect(firstBlock().label).toBe("Rome to Paris");
    });

    it("records no Grouping handle while the Group by is off", () => {
      setLiveGrouping({ keys: [{ kind: "folder" }] });
      useNamedQueryStore.getState().setEnabled(LIVE_GROUPING_ID, false);
      captureSceneBlock();
      expect(firstBlock().enables).toEqual(["seed", "path"]);
      expect(copies()).toHaveLength(0);
    });

    it("records no Grouping handle before anything has grouped the Scene", () => {
      captureSceneBlock();
      expect(firstBlock().enables).toEqual(["seed", "path"]);
    });

    it("reuses one copy when the Scene is captured twice", () => {
      setLiveGrouping({ keys: [{ kind: "folder" }] });
      captureSceneBlock();
      captureSceneBlock();
      const [first, second] = useSequenceStore.getState().sequences[0]!.blocks;
      expect(copies()).toHaveLength(1);
      expect(second!.enables).toEqual(first!.enables);
    });

    it("mints a second copy once the Group by has moved on", () => {
      setLiveGrouping({ keys: [{ kind: "folder" }] });
      captureSceneBlock();
      setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
      captureSceneBlock();
      expect(copies()).toHaveLength(2);
      const blocks = useSequenceStore.getState().sequences[0]!.blocks;
      expect(blocks[0]!.enables.at(-1)).not.toBe(blocks[1]!.enables.at(-1));
    });

    it("does not count a kept copy as a query to capture", () => {
      setLiveGrouping({ keys: [{ kind: "folder" }] });
      freezeLiveGrouping();
      expect(copies()).toHaveLength(1);
      expect(hasCapturableQueries(copies())).toBe(false);
    });
  });
});
