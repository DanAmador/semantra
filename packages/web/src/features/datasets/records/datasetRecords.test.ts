import { beforeEach, describe, expect, it } from "vitest";

import { importedRecords, sceneRecords } from "./datasetRecords";
import { cellText, cellValue, recordsTable, type DatasetRecords } from "./recordsModel";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { queryClient } from "@/shared/api/queryClient";

/** A small made-up library: two kinds with their own fields, and two relations, one with a field. */
const LIBRARY = JSON.stringify({
  directed: true,
  nodes: [
    { id: "b1", label: "Dune", type: "Book", pages: 612, genre: "science fiction", in_print: true },
    { id: "b2", label: "Emma", type: "Book", pages: 474, genre: "novel", in_print: false },
    { id: "a1", label: "Frank Herbert", type: "Author", born: 1920 },
    { id: "a2", label: "Jane Austen", type: "Author", born: 1775 },
  ],
  links: [
    { source: "a1", target: "b1", relation: "wrote", year: 1965 },
    { source: "a2", target: "b2", relation: "wrote", year: 1815 },
    { source: "b1", target: "b2", relation: "cites" },
  ],
});

const labels = (records: DatasetRecords, type: "kind" | "relation", key: string): string[] =>
  recordsTable(records, { type, key })!.columns.map((column) => column.label);

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});

describe("an imported Dataset's nodes and links", () => {
  const importLibrary = async () => {
    const imported = await importGraphFile({ name: "library.json", text: LIBRARY });
    return { sourceId: imported.sourceId, records: importedRecords(getImportedDataset(imported.sourceId)!) };
  };

  it("are its own record: every node and link its files gave, by their ids in the Scene", async () => {
    const { sourceId, records } = await importLibrary();
    expect(records.soFar).toBe(false);
    expect(records.nodes.map((node) => [node.id, node.name, node.kind])).toEqual([
      [`${sourceId}:b1`, "Dune", "Book"],
      [`${sourceId}:b2`, "Emma", "Book"],
      [`${sourceId}:a1`, "Frank Herbert", "Author"],
      [`${sourceId}:a2`, "Jane Austen", "Author"],
    ]);
    expect(records.links.map((link) => [link.relation, link.from.name, link.to.name])).toEqual([
      ["wrote", "Frank Herbert", "Dune"],
      ["wrote", "Jane Austen", "Emma"],
      ["cites", "Dune", "Emma"],
    ]);
    // A row leads to its node and its link in the Scene by these ids.
    const { graph } = useGraphStore.getState().brain;
    expect(records.nodes.every((node) => graph.hasNode(node.id))).toBe(true);
    expect(records.links.every((link) => graph.hasEdge(link.id))).toBe(true);
    expect(records.links[0]!.from.id).toBe(`${sourceId}:a1`);
  });

  it("show only the file's own fields: nothing the importer wrote beside them is a column", async () => {
    const { records } = await importLibrary();
    const fileFields = (kind: string) =>
      (JSON.parse(LIBRARY) as { nodes: Record<string, unknown>[] }).nodes
        .filter((node) => node.type === kind)
        .flatMap((node) => Object.keys(node));
    const shown = (kind: string) => labels(records, "kind", kind).slice(1);
    expect(shown("Book").length).toBeGreaterThan(0);
    for (const kind of ["Book", "Author"]) {
      for (const field of shown(kind)) expect(fileFields(kind)).toContain(field);
    }
    expect(shown("Book")).toEqual(expect.arrayContaining(["pages", "genre", "in_print"]));
    expect(shown("Author")).toContain("born");
    // A Book has no `born`, though the importer gives every node every key.
    expect(shown("Book")).not.toContain("born");
    expect(labels(records, "relation", "wrote")).toEqual(expect.arrayContaining(["From", "To", "year"]));
    expect(labels(records, "relation", "wrote")).not.toContain("inferred");
    expect(labels(records, "relation", "wrote")).not.toContain("sourceId");
  });

  it("order a kind's fields by their role in the Blueprint, the fields a node is read by last", async () => {
    // Ten books in two genres: enough for the Blueprint to see that a genre groups them.
    const shelf = JSON.stringify({
      nodes: Array.from({ length: 10 }, (_, index) => ({
        id: `b${index}`,
        label: `Book ${index}`,
        type: "Book",
        pages: 100 + index * 37,
        genre: index % 2 === 0 ? "novel" : "essay",
      })),
      links: [],
    });
    const { sourceId } = await importGraphFile({ name: "shelf.json", text: shelf });
    const dataset = getImportedDataset(sourceId)!;
    const roles = Object.fromEntries(dataset.blueprint.kinds[0]!.fields.map((field) => [field.name, field.role]));
    expect(roles).toMatchObject({ genre: "category", pages: "number" });
    // What groups the nodes comes before what measures them, as the Mapping panel lists roles;
    // the file's id and kind fields, which every node is read by, come last.
    expect(labels(importedRecords(dataset), "kind", "Book")).toEqual(["Name", "genre", "pages", "type", "id"]);
  });

  it("show a field the file has, whatever its name: only what the importer wrote is left out", async () => {
    const team = JSON.stringify({
      nodes: [
        { id: "p1", label: "Ann", type: "Player", position: "Goalkeeper", number: 1 },
        { id: "p2", label: "Bea", type: "Player", position: "Striker", number: 9 },
        { id: "p3", label: "Cat", type: "Player", position: "Defender", number: 4 },
      ],
      links: [],
    });
    const { sourceId } = await importGraphFile({ name: "team.json", text: team });
    const records = importedRecords(getImportedDataset(sourceId)!);
    const columns = labels(records, "kind", "Player");
    expect(columns).toEqual(expect.arrayContaining(["position", "number"]));
    expect(columns).not.toContain("Place");
    expect(columns).not.toContain("importedDatasetId");
    expect(columns).not.toContain("externalId");
    expect(columns).not.toContain("provenanceRunIds");
  });

  it("show the place a read made of x, y and z as one column, with its three numbers", async () => {
    const points = JSON.stringify({
      nodes: Array.from({ length: 6 }, (_, index) => ({
        id: `n${index}`,
        label: `Point ${index}`,
        type: "Pt",
        x: index,
        y: index * 2,
        z: index * 3,
        mass: index + 1,
      })),
      links: [],
    });
    const { sourceId } = await importGraphFile({ name: "points.json", text: points });
    const records = importedRecords(getImportedDataset(sourceId)!);
    const table = recordsTable(records, { type: "kind", key: "Pt" })!;
    expect(table.columns.map((column) => column.label)).toContain("Place");
    const place = table.columns.find((column) => column.place)!;
    const second = table.rows.find((row) => row.name === "Point 1")!;
    expect(cellText(cellValue(second, place))).toBe("[1, 2, 3]");
  });

  it("put the field a link's relation is read from after its other fields", async () => {
    const { records } = await importLibrary();
    expect(labels(records, "relation", "wrote")).toEqual(["From", "To", "year", "relation"]);
  });

  it("are read once for a Dataset as it is", async () => {
    const { sourceId, records } = await importLibrary();
    expect(importedRecords(getImportedDataset(sourceId)!)).toBe(records);
  });

  it("stay whole while the Scene shows none of it", async () => {
    const { sourceId } = await importLibrary();
    useGraphStore.getState().resetScene();
    expect(importedRecords(getImportedDataset(sourceId)!).nodes).toHaveLength(4);
  });
});

describe("what the Scene holds of a Dataset", () => {
  const fetchInto = async (sourceId: string, queryId: string, payload: Parameters<ReturnType<typeof useGraphStore.getState>["ingest"]>[0]) =>
    useGraphStore.getState().ingest(payload, { sourceId: `${sourceId}:${queryId}` });

  const read = (sourceId: string, soFar = true) => {
    const { brain, sourceIndex, edgeSourceIndex } = useGraphStore.getState();
    return sceneRecords({ graph: brain.graph, sourceId, sourceIndex, edgeSourceIndex, soFar });
  };

  it("is what was fetched so far, across the Queries that fetched it", async () => {
    await fetchInto("wd", "q1", {
      nodes: [
        { id: "wd:Q1", label: "Ada Lovelace", type: "human", properties: { sourceId: "wd", provenanceRunIds: ["r1"], description: "mathematician" } },
        { id: "wd:Q2", label: "London", type: "city", properties: { sourceId: "wd", provenanceRunIds: ["r1"] } },
      ],
      links: [{ id: "wd:Q1:P19:Q2", source: "wd:Q1", target: "wd:Q2", type: "place of birth", properties: { sourceId: "wd", provenanceRunIds: ["r1"] } }],
    });
    await fetchInto("wd", "q2", {
      nodes: [{ id: "wd:Q3", label: "Charles Babbage", type: "human", properties: { sourceId: "wd", provenanceRunIds: ["r2"], description: "polymath" } }],
      links: [],
    });
    // Another Dataset's nodes are not this one's.
    await fetchInto("other", "q1", { nodes: [{ id: "other:1", label: "Elsewhere", type: "human" }], links: [] });

    const records = read("wd");
    expect(records.soFar).toBe(true);
    expect(records.nodes.map((node) => [node.name, node.kind])).toEqual([
      ["Ada Lovelace", "human"],
      ["London", "city"],
      ["Charles Babbage", "human"],
    ]);
    expect(records.links).toEqual([
      expect.objectContaining({
        id: "wd:Q1:P19:Q2",
        relation: "place of birth",
        from: { id: "wd:Q1", name: "Ada Lovelace" },
        to: { id: "wd:Q2", name: "London" },
      }),
    ]);
    expect(labels(records, "kind", "human")).toEqual(["Name", "description"]);
    expect(labels(records, "relation", "place of birth")).toEqual(["From", "To"]);
    expect(recordsTable(records, { type: "kind", key: "human" })).toMatchObject({ count: 2, soFar: true });
  });

  it("is empty for a Dataset nothing was fetched from", () => {
    expect(read("wd")).toEqual({ nodes: [], links: [], soFar: true });
  });
});
