// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { inferSceneBlueprint } from "./sceneBlueprint";
import { getDatasetBlueprint, useDatasetBlueprint } from "./datasetBlueprint";

import { useGraphStore } from "@/entities/brain/store";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { buildPayload, buildSeedPayload } from "@/entities/query/lib/wikidataConnector/payload";
import { WIKIDATA_ENTITY_PREFIX, type SparqlRow } from "@/entities/query/lib/wikidataConnector/sparql";

vi.mock("@/entities/query/lib/wikidataConnector/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/entities/query/lib/wikidataConnector/identity")>()),
  resolvePathLabels: vi.fn(async () => new Map([["Q5", "human"]])),
}));

const WD = "wikidata-live";
const ent = (id: string) => `${WIKIDATA_ENTITY_PREFIX}${id}`;

type Neighbour = [prop: string, propLabel: string, qid: string, label: string, classId: string, classLabel: string];
const rows = (center: string, neighbours: Neighbour[]): SparqlRow[] =>
  neighbours.map(([prop, propLabel, qid, label, classId, classLabel]) => ({
    item: ent(center),
    prop: ent(prop),
    propLabel,
    neighbor: ent(qid),
    neighborLabel: label,
    neighborInstance: ent(classId),
    neighborInstanceLabel: classLabel,
    direction: "out",
  }));

/** A fetch landing in the Scene, as the source store ingests one (`${sourceId}:${queryId}`). */
const land = (payload: Awaited<ReturnType<typeof buildSeedPayload>>, queryId: string) =>
  useGraphStore.getState().ingest(payload, { sourceId: `${WD}:${queryId}` });

const searchMarieCurie = async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      json: async () => ({
        entities: {
          Q7186: {
            labels: { en: { value: "Marie Curie" } },
            claims: { P31: [{ mainsnak: { datavalue: { value: { id: "Q5" } } } }] },
          },
        },
      }),
    })),
  );
  await land(await buildSeedPayload("Q7186", "run-0", WD), "search");
};

// Expand Marie Curie, then Pierre Curie.
const expandTwice = async () => {
  await land(
    buildPayload(
      rows("Q7186", [
        ["P19", "place of birth", "Q270", "Warsaw", "Q515", "city"],
        ["P69", "educated at", "Q209842", "University of Paris", "Q3918", "university"],
        ["P26", "spouse", "Q37463", "Pierre Curie", "Q5", "human"],
      ]),
      "Q7186",
      "run-1",
      WD,
    ),
    "expand-1",
  );
  await land(
    buildPayload(
      rows("Q37463", [
        ["P19", "place of birth", "Q90", "Paris", "Q515", "city"],
        ["P69", "educated at", "Q209842", "University of Paris", "Q3918", "university"],
      ]),
      "Q37463",
      "run-2",
      WD,
    ),
    "expand-2",
  );
};

const kinds = () =>
  getDatasetBlueprint(WD)!.kinds.map(({ name, count, wikidataId }) => ({ name, count, wikidataId }));
const relations = () =>
  getDatasetBlueprint(WD)!.relations.map(({ name, count, wikidataId }) => ({ name, count, wikidataId }));

beforeEach(() => {
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a live Wikidata Dataset's Blueprint", () => {
  it("is none before anything is fetched", () => {
    expect(getDatasetBlueprint(WD)).toBeUndefined();
  });

  it("search Marie Curie, expand twice: human (Q5) and the fetched relations, with counts and property ids", async () => {
    await searchMarieCurie();
    expect(kinds()).toEqual([{ name: "human", count: 1, wikidataId: "Q5" }]);

    await expandTwice();
    expect(kinds()).toEqual([
      { name: "city", count: 2, wikidataId: "Q515" },
      { name: "human", count: 2, wikidataId: "Q5" },
      { name: "university", count: 1, wikidataId: "Q3918" },
    ]);
    expect(relations()).toEqual([
      { name: "educated at", count: 2, wikidataId: "P69" },
      { name: "place of birth", count: 2, wikidataId: "P19" },
      { name: "spouse", count: 1, wikidataId: "P26" },
    ]);
    expect(getDatasetBlueprint(WD)!.relations.find((r) => r.name === "place of birth")?.pairs).toEqual([
      { from: "human", to: "city", count: 2 },
    ]);
  });

  it("one more expand adds what it brought", async () => {
    await searchMarieCurie();
    await expandTwice();
    await land(
      buildPayload(
        rows("Q7186", [["P166", "award received", "Q38104", "Nobel Prize in Physics", "Q7191", "Nobel Prize"]]),
        "Q7186",
        "run-3",
        WD,
      ),
      "expand-3",
    );
    expect(kinds()).toContainEqual({ name: "Nobel Prize", count: 1, wikidataId: "Q7191" });
    expect(relations()).toContainEqual({ name: "award received", count: 1, wikidataId: "P166" });
    expect(relations()).toContainEqual({ name: "place of birth", count: 2, wikidataId: "P19" });
  });

  it("a removed node leaves the counts", async () => {
    await searchMarieCurie();
    await expandTwice();
    let pierre = "";
    useGraphStore.getState().brain.graph.forEachNode((id, attributes) => {
      if (attributes.label === "Pierre Curie") pierre = id;
    });
    useGraphStore.getState().removeNodes([pierre]);

    // Paris stays in the Scene, without its link.
    expect(kinds()).toEqual([
      { name: "city", count: 2, wikidataId: "Q515" },
      { name: "human", count: 1, wikidataId: "Q5" },
      { name: "university", count: 1, wikidataId: "Q3918" },
    ]);
    expect(relations()).toEqual([
      { name: "educated at", count: 1, wikidataId: "P69" },
      { name: "place of birth", count: 1, wikidataId: "P19" },
    ]);
  });

  it("is worked out once per landed fetch, not per read", async () => {
    await searchMarieCurie();
    await expandTwice();
    expect(getDatasetBlueprint(WD)).toBe(getDatasetBlueprint(WD));
  });

  it("re-renders a reader when a fetch lands", async () => {
    const { result } = renderHook(() => useDatasetBlueprint(WD));
    expect(result.current).toBeUndefined();
    await act(searchMarieCurie);
    expect(result.current?.kinds.map((kind) => kind.name)).toEqual(["human"]);
    await act(expandTwice);
    expect(result.current?.relations).toHaveLength(3);
  });

  it("an imported Dataset keeps the Blueprint its import inferred", () => {
    const { sourceId } = importedConnector.fileImport.importFile({
      name: "tiny.graph.json",
      text: JSON.stringify({ nodes: [{ id: "a", type: "Part" }], links: [] }),
    });
    expect(getDatasetBlueprint(sourceId)).toBe(useImportedDatasetStore.getState().datasets.get(sourceId)?.blueprint);
  });

  it("takes no Wikidata id that is not a bare Q or P id", () => {
    const nodes = {
      a: { type: "human", properties: { instanceOfIds: ["http://www.wikidata.org/entity/Q5"] } },
      b: { type: "city", properties: { instanceOfIds: ["Q515"] } },
    } as Record<string, { type: string; properties: unknown }>;
    const edge = { type: "knows", properties: { wikidataPropertyId: "P" } };
    const graph = {
      hasNode: (id: string) => id in nodes,
      getNodeAttributes: (id: string) => nodes[id],
      outEdges: (id: string) => (id === "a" ? ["e"] : []),
      target: () => "b",
      getEdgeAttributes: () => edge,
    };
    const blueprint = inferSceneBlueprint({ graph } as never, new Map([["s:q", new Set(["a", "b"])]]), "s");
    expect(blueprint?.kinds.find((kind) => kind.name === "human")?.wikidataId).toBeUndefined();
    expect(blueprint?.kinds.find((kind) => kind.name === "city")?.wikidataId).toBe("Q515");
    expect(blueprint?.relations[0]?.wikidataId).toBeUndefined();
  });
});
