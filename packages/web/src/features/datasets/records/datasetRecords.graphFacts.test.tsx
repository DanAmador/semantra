// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { importedRecords, sceneRecords, useDatasetRecords, withGraphFacts } from "./datasetRecords";
import { cellText, cellValue, recordsTable, type DatasetRecords } from "./recordsModel";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { graphFactsFor, registerGraphFact, type GraphFact } from "@/features/graph-facts/graphFacts";
import { queryClient } from "@/shared/api/queryClient";

/**
 * A Dataset's records table lists each node's Graph facts (#216) as columns after its own fields:
 * worked out from the Scene's graph, each its own column, never one of the file's fields.
 */

/** Two books, their authors, who wrote what, and one citation: Dune has 2 links, Emma 2, each author 1. */
const LIBRARY = JSON.stringify({
  directed: true,
  nodes: [
    { id: "b1", label: "Dune", type: "Book", pages: 612 },
    { id: "b2", label: "Emma", type: "Book", pages: 474 },
    { id: "a1", label: "Frank Herbert", type: "Author", born: 1920 },
    { id: "a2", label: "Jane Austen", type: "Author", born: 1775 },
  ],
  links: [
    { source: "a1", target: "b1", relation: "wrote" },
    { source: "a2", target: "b2", relation: "wrote" },
    { source: "b1", target: "b2", relation: "cites" },
  ],
});

const takeBacks: (() => void)[] = [];

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});

afterEach(() => {
  cleanup();
  for (const takeBack of takeBacks.splice(0)) takeBack();
});

const importLibrary = async () => (await importGraphFile({ name: "library.json", text: LIBRARY })).sourceId;

const column = (records: DatasetRecords, kind: string, label: string) => {
  const table = recordsTable(records, { type: "kind", key: kind })!;
  const at = table.columns.find((entry) => entry.label === label);
  return { table, column: at, values: at ? table.rows.map((row) => cellText(cellValue(row, at))) : [] };
};

describe("a Dataset's records with their Graph facts", () => {
  it("list the number of links as a last, numeric column of every kind's table", async () => {
    const sourceId = await importLibrary();
    const records = withGraphFacts(importedRecords(getImportedDataset(sourceId)!), graphFactsFor(useGraphStore.getState().brain));
    const books = column(records, "Book", "number of links");
    // After every field the file gave, the ones a node is read by included.
    expect(books.table.columns.map((entry) => entry.label)).toEqual(["Name", "pages", "type", "id", "number of links", "role"]);
    expect(books.column).toMatchObject({ id: "fact:number of links", role: "fact", fact: "number of links", numeric: true });
    expect(books.values).toEqual(["2", "2"]);
    expect(column(records, "Author", "number of links").values).toEqual(["1", "1"]);
    // The file's own fields are as they were: the fact is no field of the node.
    expect(records.nodes.every((node) => !("number of links" in node.fields))).toBe(true);
  });

  it("are the records as they were when the Scene has no facts for their nodes", async () => {
    const sourceId = await importLibrary();
    const records = importedRecords(getImportedDataset(sourceId)!);
    useGraphStore.getState().resetScene();
    const withFacts = withGraphFacts(records, graphFactsFor(useGraphStore.getState().brain));
    expect(column(withFacts, "Book", "number of links").column).toBeUndefined();
  });

  it("list a Dataset read off the Scene's facts too, and a Connector's own", async () => {
    const pages: GraphFact = {
      name: "linked",
      kind: "yes-or-no",
      hint: "whether a node has any link",
      workOut: (graph) => {
        const linked = new Set(graph.links.flatMap((link) => [link.source, link.target]));
        return new Map(graph.nodes.map((node) => [node.id, linked.has(node.id)]));
      },
    };
    takeBacks.push(registerGraphFact(pages));
    await useGraphStore.getState().ingest(
      {
        nodes: [
          { id: "wd:Q1", label: "Ada Lovelace", type: "human", properties: { sourceId: "wd", description: "mathematician" } },
          { id: "wd:Q2", label: "London", type: "city", properties: { sourceId: "wd" } },
          { id: "wd:Q3", label: "Charles Babbage", type: "human", properties: { sourceId: "wd", description: "polymath" } },
        ],
        links: [{ id: "wd:Q1:P19:Q2", source: "wd:Q1", target: "wd:Q2", type: "place of birth", properties: { sourceId: "wd" } }],
      },
      { sourceId: "wd:q1" }
    );
    const { brain, sourceIndex, edgeSourceIndex } = useGraphStore.getState();
    const records = withGraphFacts(sceneRecords({ graph: brain.graph, sourceId: "wd", sourceIndex, edgeSourceIndex, soFar: true }), graphFactsFor(brain));
    const people = column(records, "human", "number of links");
    expect(people.table.columns.map((entry) => entry.label)).toEqual(["Name", "description", "number of links", "role", "linked"]);
    expect(people.values).toEqual(["1", "0"]);
    expect(column(records, "human", "linked").values).toEqual(["yes", "no"]);
    expect(column(records, "human", "role").values).toEqual(["Hub", "Unlinked"]);
  });

  it("sit beside a Dataset's own links field, each with its own values", async () => {
    const { sourceId } = await importGraphFile({
      name: "pages.json",
      text: JSON.stringify({
        directed: true,
        nodes: [
          { id: "p1", label: "Home", type: "Page", links: "https://example.org/a" },
          { id: "p2", label: "About", type: "Page", links: "https://example.org/b" },
        ],
        links: [{ source: "p1", target: "p2", relation: "cites" }],
      }),
    });
    const records = withGraphFacts(importedRecords(getImportedDataset(sourceId)!), graphFactsFor(useGraphStore.getState().brain));
    expect(column(records, "Page", "links").values).toEqual(["https://example.org/a", "https://example.org/b"]);
    expect(column(records, "Page", "number of links").values).toEqual(["1", "1"]);
  });

  it("are read again when the Scene's graph changes, for an imported Dataset too", async () => {
    const sourceId = await importLibrary();
    const { result } = renderHook(() => useDatasetRecords(sourceId));
    const dune = () => result.current.nodes.find((node) => node.name === "Dune")!.facts?.["number of links"];
    expect(dune()).toBe(2);
    act(() => {
      const { brain } = useGraphStore.getState();
      brain.mutate.addEdge("extra", `${sourceId}:a2`, `${sourceId}:b1`, {
        id: "extra",
        source: `${sourceId}:a2`,
        target: `${sourceId}:b1`,
        type: "cites",
      });
    });
    // One read per frame: the coalesced re-read lands on the next one.
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    });
    expect(dune()).toBe(3);
  });
});
