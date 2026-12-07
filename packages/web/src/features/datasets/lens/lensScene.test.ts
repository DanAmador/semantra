import type { Blueprint } from "@semantra/core";
import Graph from "graphology";
import { describe, expect, it } from "vitest";

import { lensLayout } from "./lensModel";
import { lensSceneInput } from "./lensScene";

import type { GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";

const blueprint: Blueprint = {
  kinds: [
    { name: "human", wikidataId: "Q5", count: 0, fields: [] },
    { name: "city", wikidataId: "Q515", count: 0, fields: [] },
  ],
  relations: [
    { name: "place of birth", count: 0, directed: false, character: "unknown", pairs: [{ from: "human", to: "city", count: 0 }] },
    { name: "spouse", count: 0, directed: false, character: "unknown", pairs: [{ from: "human", to: "human", count: 0 }] },
  ],
  fields: [],
};

const row = (over: Partial<DatasetRowModel>): DatasetRowModel =>
  ({ sourceId: "imported-wikidata", name: "Wikidata", tone: "#888", loadEnabled: true, datasetId: "imported-wikidata", ...over }) as DatasetRowModel;

const input = (rows: DatasetRowModel[]) =>
  lensSceneInput({
    brain: { graph: new Graph() } as unknown as GraphologyBrain,
    sourceIndex: new Map(),
    rows,
    blueprintOf: () => blueprint,
  });

describe("lensSceneInput, a Dataset with no nodes in the Scene", () => {
  it("is drawn from its Blueprint: its kinds, and an arrow per relation", () => {
    const layout = lensLayout({ ...input([row({})]), width: 800, height: 600 });
    expect(layout.datasets[0]!.kinds.map((kind) => kind.name).sort()).toEqual(["city", "human"]);
    expect(layout.arrows.map((arrow) => arrow.relation).sort()).toEqual(["place of birth", "spouse"]);
  });

  it("is not drawn while its load is switched off", () => {
    expect(input([row({ loadEnabled: false })]).nodes).toEqual([]);
  });
});
