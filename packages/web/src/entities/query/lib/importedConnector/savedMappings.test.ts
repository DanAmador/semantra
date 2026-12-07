import { GRAPHIFY_READY_MAPPING, type ReadyMapping } from "@semantra/core";
import { IDBFactory } from "fake-indexeddb";
import { createStore, get, set, type UseStore } from "idb-keyval";
import { beforeEach, describe, expect, it, vi } from "vitest";

// IndexedDB for this browser's saved mappings, before anything opens it.
vi.stubGlobal("indexedDB", new IDBFactory());

import {
  allReadyMappings,
  deleteReadyMapping,
  loadSavedMappings,
  mappingNameTaken,
  readWithNow,
  readyMappingOf,
  readyMappingThatRead,
  renameReadyMapping,
  useSavedMappingsStore,
} from "./savedMappings";

/** Your mappings can be renamed and deleted (#196), here at once and in what this browser keeps. */

const mine = (id: string, name: string): ReadyMapping => ({ ...GRAPHIFY_READY_MAPPING, id: `saved:${id}`, name });
const BIKE = mine("bike", "My bike");
const SHOP = mine("shop", "Shop floor");

/** What this browser keeps, reached as another tab reaches it: the same IndexedDB, not this tab's list. */
let browser: UseStore | undefined;
const browserStore = (): UseStore => (browser ??= createStore("semantra-mappings", "saved"));
const keptNow = async (): Promise<readonly ReadyMapping[]> => (await get<ReadyMapping[]>("ready-mappings", browserStore())) ?? [];
const keep = (saved: readonly ReadyMapping[]): Promise<void> => set("ready-mappings", saved, browserStore());
const savedNow = (): readonly ReadyMapping[] => useSavedMappingsStore.getState().saved;

/** This tab and this browser both hold `saved`. */
const savedHereAndKept = async (saved: readonly ReadyMapping[]) => {
  await keep(saved);
  useSavedMappingsStore.getState().replaceAll(saved);
};

beforeEach(async () => {
  await savedHereAndKept([]);
});

describe("renaming one of Your mappings", () => {
  it("renames it here at once and in this browser, and keeps everything else about it", async () => {
    await savedHereAndKept([BIKE, SHOP]);
    const renaming = renameReadyMapping(BIKE.id, "  Road bike ");
    // At once: the next drop, and the library, read the new name before the browser has it.
    expect(savedNow().map((ready) => ready.name)).toEqual(["Road bike", "Shop floor"]);
    await renaming;
    expect(await keptNow()).toEqual([{ ...BIKE, name: "Road bike" }, SHOP]);
    expect(readyMappingOf(BIKE.id)?.name).toBe("Road bike");
  });

  it("keeps a blank name from replacing the one it has", async () => {
    await savedHereAndKept([BIKE]);
    await renameReadyMapping(BIKE.id, "   ");
    expect(savedNow()).toEqual([BIKE]);
    expect(await keptNow()).toEqual([BIKE]);
  });

  // #196 review: two of Your mappings with one name could not be told apart anywhere.
  it("refuses a name another of Your mappings has, whatever its case and spaces", async () => {
    await savedHereAndKept([BIKE, SHOP]);
    expect(mappingNameTaken("  shop   FLOOR ", BIKE.id)).toBe(true);
    await renameReadyMapping(BIKE.id, "  shop   FLOOR ");
    expect(savedNow().map((ready) => ready.name)).toEqual(["My bike", "Shop floor"]);
    expect(await keptNow()).toEqual([BIKE, SHOP]);
  });

  it("lets a mapping keep its own name in other letters, and take a name nobody has", async () => {
    await savedHereAndKept([BIKE, SHOP]);
    expect(mappingNameTaken("MY BIKE", BIKE.id)).toBe(false);
    await renameReadyMapping(BIKE.id, "MY BIKE");
    expect(savedNow()[0]?.name).toBe("MY BIKE");
    expect(mappingNameTaken("Road bike", BIKE.id)).toBe(false);
  });

  it("leaves a Connector's Ready mapping alone: only Your mappings are renamed", async () => {
    await savedHereAndKept([BIKE]);
    await renameReadyMapping(GRAPHIFY_READY_MAPPING.id, "Mine now");
    expect(readyMappingOf(GRAPHIFY_READY_MAPPING.id)?.name).toBe(GRAPHIFY_READY_MAPPING.name);
    expect(savedNow()).toEqual([BIKE]);
  });

  it("leaves what another tab saved since this one read the list", async () => {
    await savedHereAndKept([BIKE]);
    const theirs = mine("theirs", "Theirs");
    await keep([theirs, BIKE]);
    await renameReadyMapping(BIKE.id, "Road bike");
    expect(await keptNow()).toEqual([theirs, { ...BIKE, name: "Road bike" }]);
    expect(savedNow()).toEqual([theirs, { ...BIKE, name: "Road bike" }]);
  });
});

describe("deleting one of Your mappings", () => {
  it("deletes it here at once and in this browser, so the next drop no longer tries it", async () => {
    await savedHereAndKept([BIKE, SHOP]);
    const deleting = deleteReadyMapping(BIKE.id);
    expect(savedNow()).toEqual([SHOP]);
    expect(allReadyMappings().map((ready) => ready.id)).not.toContain(BIKE.id);
    expect(readyMappingOf(BIKE.id)).toBeUndefined();
    await deleting;
    expect(await keptNow()).toEqual([SHOP]);
  });

  it("is gone on the next visit too", async () => {
    await savedHereAndKept([BIKE, SHOP]);
    await deleteReadyMapping(SHOP.id);
    useSavedMappingsStore.getState().replaceAll([]);
    await loadSavedMappings();
    expect(savedNow()).toEqual([BIKE]);
  });

  it("leaves a Connector's Ready mapping where it is", async () => {
    await savedHereAndKept([BIKE]);
    await deleteReadyMapping(GRAPHIFY_READY_MAPPING.id);
    expect(readyMappingOf(GRAPHIFY_READY_MAPPING.id)).toBeDefined();
    expect(savedNow()).toEqual([BIKE]);
  });

  // #196 review: a Dataset read with it keeps the reading it had, so what it is counted against
  // (its corrections, Reset) is still that mapping for the rest of the session.
  it("keeps it for the Datasets this session read with it, and never tries it on a drop", async () => {
    await savedHereAndKept([BIKE, SHOP]);
    await deleteReadyMapping(BIKE.id);
    expect(readyMappingThatRead(BIKE.id)).toEqual(BIKE);
    expect(readyMappingOf(BIKE.id)).toBeUndefined();
    expect(allReadyMappings().map((ready) => ready.id)).not.toContain(BIKE.id);
    // One still here, and a Connector's, are what they are.
    expect(readyMappingThatRead(SHOP.id)).toEqual(SHOP);
    expect(readyMappingThatRead(GRAPHIFY_READY_MAPPING.id)?.id).toBe(GRAPHIFY_READY_MAPPING.id);
    expect(readyMappingThatRead("saved:never")).toBeUndefined();
  });

  it("leaves what another tab saved since this one read the list", async () => {
    await savedHereAndKept([BIKE, SHOP]);
    const theirs = mine("theirs", "Theirs");
    await keep([theirs, BIKE, SHOP]);
    await deleteReadyMapping(BIKE.id);
    expect(await keptNow()).toEqual([theirs, SHOP]);
    expect(savedNow()).toEqual([theirs, SHOP]);
  });
});

describe("what a Dataset was read with, now", () => {
  it("names one of Your mappings by the name it has now, after a rename", () => {
    const saved = [{ ...BIKE, name: "Road bike" }];
    expect(readWithNow({ id: BIKE.id, name: "My bike" }, saved)).toEqual({ id: BIKE.id, name: "Road bike" });
  });

  it("says a mapping deleted since no longer exists, by the name it had", () => {
    expect(readWithNow({ id: BIKE.id, name: "My bike" }, [SHOP])).toEqual({ id: BIKE.id, name: "My bike", gone: true });
  });

  it("names a Connector's Ready mapping as it is, and nothing for files read as the data suggests", () => {
    expect(readWithNow({ id: GRAPHIFY_READY_MAPPING.id, name: "Graphify" }, [])).toEqual({
      id: GRAPHIFY_READY_MAPPING.id,
      name: GRAPHIFY_READY_MAPPING.name,
    });
    expect(readWithNow(null, [])).toBeNull();
  });
});
