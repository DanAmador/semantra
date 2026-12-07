import { describe, expect, it } from "vitest";

import { cardDatasets } from "./cardDatasets";

import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";

const row = (sourceId: string, name: string, overrides: Partial<DatasetRowModel> = {}): DatasetRowModel => ({
  sourceId,
  name,
  type: "Imported",
  tone: "#6b8f5e",
  nodeCount: 10,
  linkCount: 4,
  loadQueryId: `load-${sourceId}`,
  loadEnabled: true,
  datasetId: sourceId,
  ...overrides,
});

const live = (sourceId: string, name: string, overrides: Partial<DatasetRowModel> = {}) =>
  row(sourceId, name, { type: "Live", loadQueryId: null, datasetId: null, ...overrides });

describe("cardDatasets (#149)", () => {
  it("names nothing when no Dataset has nodes in the Scene", () => {
    expect(cardDatasets([])).toEqual({ shown: [] });
  });

  it("names one Dataset, with the Live flag only on a live one", () => {
    expect(cardDatasets([row("engine", "Engine")])).toEqual({
      shown: [{ sourceId: "engine", name: "Engine", live: false }]
    });
    expect(cardDatasets([live("wd", "Wikidata")])).toEqual({
      shown: [{ sourceId: "wd", name: "Wikidata", live: true }]
    });
  });

  it("names two Datasets in arrival order", () => {
    expect(cardDatasets([row("engine", "Engine"), live("wd", "Wikidata")])).toEqual({
      shown: [
        { sourceId: "engine", name: "Engine", live: false },
        { sourceId: "wd", name: "Wikidata", live: true },
      ]
    });
  });

  it("names the first two of three", () => {
    const card = cardDatasets([row("engine", "Engine"), live("wd", "Wikidata"), row("notes", "My notes")]);
    expect(card.shown.map((dataset) => dataset.name)).toEqual(["Engine", "Wikidata"]);
  });

  it("does not name a Dataset with no nodes in the Scene", () => {
    const card = cardDatasets([
      live("wd", "Wikidata", { nodeCount: 0 }),
      row("engine", "Engine"),
      row("notes", "My notes", { nodeCount: 0, loadEnabled: false }),
    ]);
    expect(card).toEqual({ shown: [{ sourceId: "engine", name: "Engine", live: false }] });
  });
});
