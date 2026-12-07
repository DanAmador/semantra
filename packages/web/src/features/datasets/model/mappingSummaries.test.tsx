// @vitest-environment jsdom
import { summarizeBlueprint, type BlueprintSummary, type ReadyMapping } from "@semantra/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { createStore, get, set, type UseStore } from "idb-keyval";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// IndexedDB for this browser's saved mappings, before anything opens it.
vi.stubGlobal("indexedDB", new IDBFactory());

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";

import { importBike, importGraphify, reread, resetImports } from "../mapping/__fixtures__/importedDatasets";
import { MappingPanel } from "../mapping/MappingPanel";

import { getImportedDataset } from "@/entities/query/lib/importedConnector/datasetStore";
import {
  fillMissingSummary,
  loadSavedMappings,
  readyMappingOf,
  saveReadyMapping,
  useSavedMappingsStore,
} from "@/entities/query/lib/importedConnector/savedMappings";

/** Every saved ready mapping keeps the Blueprint of the Dataset it was made on, in summary (#193). */

const savedNow = (): readonly ReadyMapping[] => useSavedMappingsStore.getState().saved;

/**
 * What this browser keeps, reached as another tab reaches it: the same IndexedDB (the names
 * `savedMappings.ts` gives it), not this tab's list.
 */
let browser: UseStore | undefined;
const browserStore = (): UseStore => (browser ??= createStore("semantra-mappings", "saved"));
const keptNow = async (): Promise<readonly ReadyMapping[]> => (await get<ReadyMapping[]>("ready-mappings", browserStore())) ?? [];
const keep = (saved: readonly ReadyMapping[]): Promise<void> => set("ready-mappings", saved, browserStore());

beforeEach(async () => {
  resetImports();
  useSavedMappingsStore.getState().replaceAll([]);
  await keep([]);
});
afterEach(cleanup);

/** The toy bike, imported, with Part renamed to Component, then saved from its panel as `name`. */
const saveCorrectedBike = async (name: string) => {
  const dataset = await importBike();
  await reread(dataset, {
    ...dataset.fileMapping,
    readings: { ...dataset.fileMapping.readings, kinds: [{ kind: "Part", rename: "Component", roles: {} }] },
  });
  render(<MappingPanel datasetId={dataset.id} />);
  fireEvent.click(screen.getByRole("button", { name: "Save as your mapping" }));
  const field = screen.getByRole("textbox", { name: "Name your mapping" });
  fireEvent.change(field, { target: { value: name } });
  await act(async () => {
    fireEvent.submit(field.closest("form")!);
  });
  await waitFor(() => expect(getImportedDataset(dataset.id)?.readWith?.name).toBe(name));
  return getImportedDataset(dataset.id)!;
};

/** What this browser kept, read back as the next visit reads it. */
const keptInBrowser = async (): Promise<readonly ReadyMapping[]> => {
  const inMemory = savedNow();
  useSavedMappingsStore.getState().replaceAll([]);
  await loadSavedMappings();
  const kept = savedNow();
  useSavedMappingsStore.getState().replaceAll(inMemory);
  return kept;
};

/** The saved mapping as one saved before summaries were kept: the same, without one. */
const withoutSummary = (ready: ReadyMapping): ReadyMapping => {
  const { summary: _summary, ...old } = ready;
  return old;
};

/** Everything saved so far as it was before summaries were kept, in this tab and in the browser. */
const forgetSummaries = async (): Promise<void> => {
  const old = savedNow().map(withoutSummary);
  useSavedMappingsStore.getState().replaceAll(old);
  await keep(old);
};

describe("saving a Mapping", () => {
  it("keeps the Blueprint of the Dataset it was made on, in summary", async () => {
    const dataset = await saveCorrectedBike("My bike");
    const [saved] = savedNow();
    expect(saved?.summary).toEqual(summarizeBlueprint(dataset.blueprint));
    // The kinds as the Dataset shows them, the correction included, and nothing counted.
    expect(saved?.summary?.kinds).toEqual([{ name: "Component" }, { name: "Part group" }]);
    expect(saved?.summary?.relations.map((relation) => [relation.name, relation.character])).toEqual([
      ["clearance", "unknown"],
      ["contains", "containment"],
      ["interference", "unknown"],
      ["physical_contact", "unknown"],
    ]);
    expect(JSON.stringify(saved?.summary)).not.toMatch(/count|\d/);
  });

  it("keeps the summary in this browser, for the next visit", async () => {
    const dataset = await saveCorrectedBike("Kept");
    await waitFor(async () => {
      const kept = (await keptInBrowser()).find((ready) => ready.name === "Kept");
      expect(kept?.summary).toEqual(summarizeBlueprint(dataset.blueprint));
    });
  });
});

describe("a mapping saved before summaries were kept", () => {
  it("gets one the next time it reads a drop, and keeps it in this browser", async () => {
    await saveCorrectedBike("My bike");
    await forgetSummaries();
    expect(savedNow()[0]?.summary).toBeUndefined();
    expect((await keptNow())[0]?.summary).toBeUndefined();

    cleanup();
    resetImports();
    const again = await importBike();
    expect(again.readWith?.name).toBe("My bike");
    const summary = summarizeBlueprint(again.blueprint);
    expect(savedNow()[0]?.summary).toEqual(summary);
    expect(summary.kinds).toEqual([{ name: "Component" }, { name: "Part group" }]);
    // Nothing else about it changed.
    expect(readyMappingOf(again.readWith!.id)?.mapping).toEqual(savedNow()[0]?.mapping);
    await waitFor(async () => expect((await keptInBrowser())[0]?.summary).toEqual(summary));
  });

  it("stays without one until a drop is read with it", async () => {
    await saveCorrectedBike("My bike");
    await forgetSummaries();
    cleanup();
    resetImports();
    // Graphify's file is read with Graphify's own ready mapping, not this one.
    const other = await importGraphify();
    expect(other.readWith?.id).toBe("graphify");
    expect(savedNow()[0]?.summary).toBeUndefined();
    expect((await keptNow())[0]?.summary).toBeUndefined();
  });
});

// Two tabs share one IndexedDB, and each keeps its own list of what was saved. A tab that wrote
// its whole list back would erase what the other saved since it read it.
describe("with the app open in another tab", () => {
  /** This tab knows `mine`; the other tab has saved `theirs` since, which only the browser knows. */
  const savedInBothTabs = async (): Promise<{ mine: ReadyMapping; theirs: ReadyMapping }> => {
    await saveCorrectedBike("Mine");
    const mine = savedNow()[0]!;
    const theirs: ReadyMapping = { ...mine, id: "saved:other-tab", name: "Theirs" };
    await keep([theirs, mine]);
    cleanup();
    resetImports();
    return { mine, theirs };
  };

  it("a drop here fills in its mapping's summary and leaves what the other tab saved", async () => {
    const saved = await savedInBothTabs();
    const mine = withoutSummary(saved.mine);
    const theirs = withoutSummary(saved.theirs);
    useSavedMappingsStore.getState().replaceAll([mine]);
    await keep([theirs, mine]);

    const again = await importBike();
    expect(again.readWith).toEqual({ id: mine.id, name: "Mine" });
    const filled = { ...mine, summary: summarizeBlueprint(again.blueprint) };
    // Only that mapping is changed in what the browser keeps: the other tab's is still there.
    await waitFor(async () => expect(await keptNow()).toEqual([theirs, filled]));
    // And this tab now has what the browser keeps.
    await waitFor(() => expect(savedNow()).toEqual([theirs, filled]));
  });

  it("a save here goes in front of what the other tab saved, not over it", async () => {
    const { mine, theirs } = await savedInBothTabs();
    expect(savedNow()).toEqual([mine]);

    const dataset = await importBike();
    const ready = await saveReadyMapping({
      name: "Mine too",
      mapping: dataset.fileMapping,
      files: dataset.files,
      blueprint: dataset.blueprint,
      readWith: dataset.readWith?.id,
    });
    expect(await keptNow()).toEqual([ready, theirs, mine]);
    expect(savedNow()).toEqual([ready, theirs, mine]);
  });
});

describe("a mapping that has a summary", () => {
  it("keeps it, whatever it reads next", async () => {
    await saveCorrectedBike("My bike");
    const made: BlueprintSummary = { kinds: [{ name: "Made on" }], relations: [] };
    useSavedMappingsStore.getState().replaceAll(savedNow().map((ready) => ({ ...ready, summary: made })));
    const before = savedNow();

    cleanup();
    resetImports();
    const again = await importBike();
    expect(again.readWith?.name).toBe("My bike");
    expect(savedNow()).toBe(before);
    expect(savedNow()[0]?.summary).toBe(made);
  });

  it("is left alone when it is one a Connector carries", async () => {
    const shipped = readyMappingOf("graphify");
    const summary = shipped?.summary;
    expect(summary?.kinds.length).toBeGreaterThan(0);
    const dataset = await importGraphify();
    expect(dataset.readWith?.id).toBe("graphify");
    await fillMissingSummary("graphify", dataset.blueprint);
    expect(savedNow()).toEqual([]);
    expect(readyMappingOf("graphify")).toBe(shipped);
    expect(readyMappingOf("graphify")?.summary).toBe(summary);
  });
});
