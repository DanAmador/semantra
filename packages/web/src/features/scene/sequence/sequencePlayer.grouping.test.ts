// @vitest-environment jsdom
//
// The player against the REAL stores: visiting a Block that names a frozen copy of the Group by
// moves the live line (scene-chrome CR8). `sequencePlayer.test.ts` pins which lever each handle
// gets; this pins what the live Group by ends up reading.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { freezeLiveGrouping, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { isGroupingQuery } from "@/entities/query/model/liveGrouping";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import type { QuerySequence } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

const setStructuralEnabled = vi.fn(async (id: string, enabled: boolean) => {
  useNamedQueryStore.getState().setEnabled(id, enabled);
});
vi.mock("@/features/scene/query-explorer/structuralQueryControls", () => ({
  setStructuralEnabled: (id: string, enabled: boolean) => setStructuralEnabled(id, enabled),
}));
vi.mock("@/features/scene/query-explorer/restoreScene", () => ({ retryNamedQuery: async () => {} }));

const { goToBlock, __resetPlayerTokenForTest } = await import("./sequencePlayer");

const live = () => {
  const line = useNamedQueryStore.getState().queries.find((query) => query.id === LIVE_GROUPING_ID);
  if (!line || !isGroupingQuery(line)) throw new Error("no live Group by");
  return line;
};
const lineOf = (handle: string) => useNamedQueryStore.getState().byHandle(handle)!;
const keysOf = () => live().producer.keys.map((key) => key.kind);

const folder = { keys: [{ kind: "folder" as const }] };
const clusters = { keys: [{ kind: "algorithm" as const, algorithm: "louvain" as const }] };

describe("goToBlock and the live Group by", () => {
  let copyA: NamedQuery;
  let copyB: NamedQuery;
  let arc: QuerySequence;

  beforeEach(() => {
    __resetPlayerTokenForTest();
    setStructuralEnabled.mockClear();
    useNamedQueryStore.getState().clear();
    setLiveGrouping(folder);
    copyA = freezeLiveGrouping()!;
    setLiveGrouping(clusters);
    copyB = freezeLiveGrouping()!;
    arc = {
      id: "s",
      title: "S",
      blocks: [
        { id: "b0", enables: [copyA.handle] },
        { id: "b1", enables: [copyB.handle] },
        { id: "b2", enables: [] },
      ],
    };
  });

  it("sets the live line's keys to copy A's, then copy B's, as each Block is visited", async () => {
    await goToBlock(arc, 0);
    expect(keysOf()).toEqual(["folder"]);
    await goToBlock(arc, 1);
    expect(keysOf()).toEqual(["algorithm"]);
    await goToBlock(arc, 0);
    expect(keysOf()).toEqual(["folder"]);
  });

  it("leaves the live line's keys for a Block that names no Grouping", async () => {
    await goToBlock(arc, 0);
    await goToBlock(arc, 2);
    expect(keysOf()).toEqual(["folder"]);
    expect(live().enabled).not.toBe(false);
  });

  it("never switches a Grouping line off, the live one and the copies alike", async () => {
    await goToBlock(arc, 0);
    await goToBlock(arc, 1);
    await goToBlock(arc, 2);
    expect(live().enabled).not.toBe(false);
    expect(lineOf(copyA.handle).enabled).not.toBe(false);
    expect(lineOf(copyB.handle).enabled).not.toBe(false);
    expect(setStructuralEnabled).not.toHaveBeenCalled();
  });

  it("switches the Group by back on if it was off, and keeps Arrange and Outline as the person had them", async () => {
    useNamedQueryStore.getState().setEnabled(LIVE_GROUPING_ID, false);
    await goToBlock(arc, 0);
    expect(live().enabled).not.toBe(false);
    expect(live().producer).toMatchObject({ arrange: true, outline: true });
    useNamedQueryStore.getState().upsert({ ...live(), producer: { ...live().producer, outline: false } });
    await goToBlock(arc, 1);
    expect(live().producer).toMatchObject({ keys: clusters.keys, arrange: true, outline: false });
  });

  it("leaves the copies themselves as they were", async () => {
    const before = [lineOf(copyA.handle), lineOf(copyB.handle)];
    await goToBlock(arc, 0);
    await goToBlock(arc, 1);
    expect([lineOf(copyA.handle), lineOf(copyB.handle)]).toEqual(before);
  });

  it("creates the live Group by when the Scene has none, so a tour beat on a fresh Scene groups it", async () => {
    useNamedQueryStore.getState().removeByHandle(live().handle);
    await goToBlock(arc, 0);
    expect(live().producer).toMatchObject({ keys: folder.keys, arrange: true, outline: true });
  });
});
