// @vitest-environment jsdom
//
// The tour's Grouping beats against the REAL stores (scene-chrome §7.4): each beat applies its
// copy to the live Group by, so the tour moves the visitor's own Group by instead of drawing a
// line of its own.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { demoTourSequence } from "./demoTour";
import { installDemoTour } from "./installDemoTour";

import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { isGroupingQuery } from "@/entities/query/model/liveGrouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";

vi.mock("@/features/scene/query-explorer/structuralQueryControls", () => ({
  setStructuralEnabled: async (id: string, enabled: boolean) => {
    useNamedQueryStore.getState().setEnabled(id, enabled);
  },
}));
vi.mock("@/features/scene/query-explorer/restoreScene", () => ({
  retryNamedQuery: async (id: string) => {
    useNamedQueryStore.getState().setEnabled(id, true);
  },
}));

const { goToBlock, __resetPlayerTokenForTest } = await import("@/features/scene/sequence/sequencePlayer");

const live = () => {
  const line = useNamedQueryStore.getState().queries.find((query) => query.id === LIVE_GROUPING_ID);
  if (!line || !isGroupingQuery(line)) throw new Error("no live Group by");
  return line;
};
const groupingLines = () => useNamedQueryStore.getState().queries.filter(isGroupingQuery);
const FOLDER_BEAT = 0;
const CLUSTERS_BEAT = 2;

describe("the demo tour's Group by beats", () => {
  beforeEach(() => {
    __resetPlayerTokenForTest();
    useNamedQueryStore.getState().clear();
    useSequenceStore.getState().clear();
    installDemoTour();
  });

  it("installs only frozen copies: no live Group by exists until a beat sets one", () => {
    expect(useNamedQueryStore.getState().queries.some((query) => query.id === LIVE_GROUPING_ID)).toBe(false);
    for (const line of groupingLines()) expect(line.producer).toMatchObject({ arrange: false, outline: false });
  });

  // F15: the tour's first Scene has no Group by yet, and the folder beat's Tree layout needs one.
  it("the folder beat creates the live Group by, arranging and outlining, on a Scene with none", async () => {
    await goToBlock(demoTourSequence(), FOLDER_BEAT);
    expect(live().producer).toMatchObject({ keys: [{ kind: "folder" }], arrange: true, outline: true });
    expect(live().enabled).not.toBe(false);
  });

  it("playing the folder beat then the clusters beat sets the live line's key each time", async () => {
    const sequence = demoTourSequence();
    await goToBlock(sequence, FOLDER_BEAT);
    expect(live().producer.keys).toEqual([{ kind: "folder" }]);
    await goToBlock(sequence, CLUSTERS_BEAT);
    expect(live().producer.keys).toEqual([{ kind: "algorithm", algorithm: "louvain" }]);
    await goToBlock(sequence, FOLDER_BEAT);
    expect(live().producer.keys).toEqual([{ kind: "folder" }]);
  });

  it("moves the visitor's own Group by and leaves the tour's copies off and not drawing", async () => {
    const sequence = demoTourSequence();
    await goToBlock(sequence, FOLDER_BEAT);
    await goToBlock(sequence, CLUSTERS_BEAT);
    const copies = groupingLines().filter((line) => line.id !== LIVE_GROUPING_ID);
    expect(copies).toHaveLength(2);
    for (const copy of copies) {
      expect(copy.enabled).toBe(false);
      expect(copy.producer).toMatchObject({ arrange: false, outline: false });
    }
  });

  it("never switches the Group by off on a beat that names none", async () => {
    const sequence = demoTourSequence();
    await goToBlock(sequence, CLUSTERS_BEAT);
    const wikidataBeat = sequence.blocks.findIndex((block) => block.id === "tour-v3-b7");
    await goToBlock(sequence, wikidataBeat);
    expect(live().enabled).not.toBe(false);
    expect(live().producer.keys).toEqual([{ kind: "algorithm", algorithm: "louvain" }]);
  });
});
