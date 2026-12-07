// @vitest-environment jsdom
// #123 fix round 1 (controller ruling): the holder of each switch is the MOST RECENTLY ENABLED
// Grouping that holds it, whatever turned it on. Before this, "newest" meant "created last",
// so re-enabling an older line from the Scene Queries panel was a silent no-op.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const { hydrateWorkspace, serializeWorkspace } = await import("@/entities/workspace/workspaceDoc");
const { goToBlock } = await import("@/features/scene/sequence/sequencePlayer");
const { setStructuralEnabled } = await import("@/features/scene/query-explorer/structuralQueryControls");
const { __resetQueryHistoryForTest, redo, undo } = await import(
  "@/features/interaction/state/queryHistoryStore"
);
const { useNamedQueryStore } = await import("@/entities/query/store/namedQueryStore");
const { useSequenceStore } = await import("@/entities/query/store/sequenceStore");
const { setLiveGrouping, groupingFlagHolders } = await import("@/entities/query/command/groupingCommands");
const { seedDrawnGrouping } = await import("@/entities/query/__fixtures__/drawnGrouping");
const { getActiveGroupings } = await import("./activeGroupings");

import type { GroupingKey } from "@/entities/query/model/grouping";
import type { QuerySequence } from "@/entities/query/model/querySequence";

const folder: GroupingKey = { kind: "folder" };
const community: GroupingKey = { kind: "field", field: "community" };

/** Lets the undo history close its same-tick batch. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const holderIds = () => {
  const holders = groupingFlagHolders();
  return { arrange: holders.arrange?.id, outline: holders.outline?.id };
};

/**
 * The reviewed scenario: a drawn folder line (off, keeping both switches, on purpose) and the live
 * community line holding them.
 */
const seed = async () => {
  const folderLine = seedDrawnGrouping({ keys: [folder] }, { enabled: false });
  const communityLine = setLiveGrouping({ keys: [community] });
  await settle();
  return { folderLine, communityLine };
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSequenceStore.getState().clear();
  __resetQueryHistoryForTest();
  toast.mockClear();
});

afterEach(() => {
  __resetQueryHistoryForTest();
});

describe("the switch holder is the Grouping switched on most recently", () => {
  it("re-enabling an older Grouping with the plain Scene Queries switch makes it hold the switches it kept", async () => {
    const { folderLine, communityLine } = await seed();
    expect(holderIds()).toEqual({ arrange: communityLine.id, outline: communityLine.id });

    // The row's on/off switch (`setRowEnabled` → `setStructuralEnabled`), not a Grouping command.
    await setStructuralEnabled(folderLine.id, true);

    expect(useNamedQueryStore.getState().byHandle(communityLine.handle)?.enabled).not.toBe(false);
    expect(holderIds()).toEqual({ arrange: folderLine.id, outline: folderLine.id });
    expect(getActiveGroupings().outline?.queryId).toBe(folderLine.id);
  });

  // scene-chrome CR8: a Block that names a Grouping line applies it to the live Group by; it does
  // not switch the line on, so no listed line takes the switches from the live one.
  it("a Block visit that names a Grouping sets the live Group by to it and leaves the switches with the live line", async () => {
    const { folderLine, communityLine } = await seed();
    const sequence: QuerySequence = {
      id: "s1",
      title: "Arc",
      blocks: [{ id: "b1", enables: [folderLine.handle] }],
    };

    await goToBlock(sequence, 0);

    const live = useNamedQueryStore.getState().byHandle(communityLine.handle);
    expect(live?.enabled).not.toBe(false);
    expect(live?.producer).toMatchObject({ keys: [folder], arrange: true, outline: true });
    expect(useNamedQueryStore.getState().byHandle(folderLine.handle)?.enabled).toBe(false);
    expect(holderIds()).toEqual({ arrange: communityLine.id, outline: communityLine.id });
  });

  it("undo gives the switches back to the previous holder, and redo takes them again", async () => {
    const { folderLine, communityLine } = await seed();
    await setStructuralEnabled(folderLine.id, true);
    await settle();
    expect(holderIds().outline).toBe(folderLine.id);

    expect(await undo()).toBe(true);
    expect(useNamedQueryStore.getState().byHandle(folderLine.handle)?.enabled).toBe(false);
    expect(holderIds()).toEqual({ arrange: communityLine.id, outline: communityLine.id });

    expect(await redo()).toBe(true);
    expect(holderIds()).toEqual({ arrange: folderLine.id, outline: folderLine.id });
  });

  it("the order survives saving and loading the scene", async () => {
    const { folderLine } = await seed();
    await setStructuralEnabled(folderLine.id, true);
    expect(holderIds().arrange).toBe(folderLine.id);

    const doc = JSON.parse(JSON.stringify(serializeWorkspace()));
    useNamedQueryStore.getState().clear();
    await hydrateWorkspace(doc);

    // Both lines come back on; list order alone would pick the community line.
    expect(holderIds()).toEqual({ arrange: folderLine.id, outline: folderLine.id });
  });
});
