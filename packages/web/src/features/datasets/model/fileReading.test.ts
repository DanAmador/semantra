import { beforeEach, describe, expect, it } from "vitest";

import { fileContributions, fileReading } from "./fileContributions";

import { importedConnector } from "@/entities/query/lib/importedConnector";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedRecords } from "@/features/datasets/records/datasetRecords";
import { datasetTables } from "@/features/datasets/records/recordsModel";

beforeEach(() => {
  useImportedDatasetStore.getState().clear();
});

/**
 * A made-up bookshelf in two files, the way an exporter splits one model: a graph of its boards
 * (each with an outline, a list of lists) and how they join, and a file of the same boards with
 * more measures and the sets that hold them. Read together they join on the board number.
 */
const BOARDS = [
  { no: 0, name: "Top", join: "glued" },
  { no: 1, name: "Side left", join: "screwed" },
  { no: 2, name: "Side right", join: "screwed" },
  { no: 3, name: "Shelf", join: "glued" },
  { no: 4, name: "Back", join: "nailed" },
];

const shelfGraph = () => ({
  name: "shelf_graph.json",
  json: {
    schema_version: "2.0",
    draft: false,
    title: "Bookshelf",
    nodes: BOARDS.map((board) => ({ board_no: board.no, board_name: board.name, outline: [[0, 0], [1, 0.2]] })),
    edges: [
      { source: 0, target: 1, joint: "glued" },
      { source: 0, target: 2, joint: "glued" },
      { source: 3, target: 1, joint: "screwed" },
      { source: 3, target: 2, joint: "screwed" },
      { source: 4, target: 1, joint: "nailed" },
    ],
    totals: { boards: 5, joints: 5, screws: 8 },
  },
});

const shelfDetails = () => ({
  name: "shelf_details.json",
  json: {
    summary: { title: "Bookshelf", boards: 5 },
    boards: Object.fromEntries(BOARDS.map((board) => [String(board.no), { board_no: board.no, board_name: board.name, weight: 1 + board.no }])),
    boardSets: {
      "10": { board_no: 10, board_name: "Frame", boards: [0, 1, 2], sets: [] },
      "11": { board_no: 11, board_name: "Inside", boards: [3, 4], sets: [] },
      "12": { board_no: 12, board_name: "Bookshelf", boards: [], sets: [10, 11] },
    },
  },
});

const asDropped = (file: { name: string; json: unknown }) => ({ name: file.name, text: JSON.stringify(file.json) });

const importShelf = (files: { name: string; json: unknown }[] = [shelfGraph(), shelfDetails()]) => {
  const source =
    files.length === 1
      ? importedConnector.fileImport.importFile(asDropped(files[0]!))
      : importedConnector.fileImport.importTogether(files.map(asDropped))!;
  return getImportedDataset(source.sourceId)!;
};

describe("fileReading (#205)", () => {
  it("says what each top-level key of two files read together holds and became", () => {
    const dataset = importShelf();
    expect(dataset.fileMapping.kinds.map((kind) => kind.name)).toEqual(["Board", "Board set"]);
    const [graph, details] = [fileReading(dataset, 0), fileReading(dataset, 1)];
    expect(graph.keys).toEqual([
      { key: "schema_version", holds: '"2.0"', became: null },
      { key: "draft", holds: "false", became: null },
      { key: "title", holds: '"Bookshelf"', became: null },
      { key: "nodes", holds: "5 items", became: "5 Board" },
      { key: "edges", holds: "5 items", became: "5 links: glued 2, screwed 2, nailed 1" },
      { key: "totals", holds: "3 keys", became: null },
    ]);
    expect(details.keys).toEqual([
      { key: "summary", holds: "2 keys", became: null },
      { key: "boards", holds: "5 keys", became: "Fields for the 5 Board, matched on their board_no" },
      { key: "boardSets", holds: "3 keys", became: "3 Board set and 7 contains links" },
    ]);
  });

  it("says what a list of lists left out, in the file it came from", () => {
    const dataset = importShelf();
    expect(dataset.stats.droppedNodeFields).toContain("outline");
    expect(fileReading(dataset, 0).leftOut).toEqual({ listsOfLists: ["outline"], hidden: [] });
    expect(fileReading(dataset, 1).leftOut).toEqual({ listsOfLists: [], hidden: [] });
  });

  it("names a field a correction hides, and a kind and relation as a correction renamed them", () => {
    const dataset = importShelf();
    const corrected = {
      ...dataset,
      fileMapping: {
        ...dataset.fileMapping,
        readings: {
          kinds: [{ kind: "Board", rename: "Panel", roles: { weight: "hide" as const } }],
          relations: [{ relation: "screwed", rename: "bolted" }],
        },
      },
    };
    expect(fileReading(corrected, 0).keys.find((entry) => entry.key === "edges")?.became).toBe(
      "5 links: glued 2, bolted 2, nailed 1",
    );
    expect(fileReading(corrected, 1).keys.find((entry) => entry.key === "boards")?.became).toBe(
      "Fields for the 5 Panel, matched on their board_no",
    );
    expect(fileReading(corrected, 1).leftOut.hidden).toEqual(["weight"]);
    expect(fileReading(corrected, 0).leftOut.hidden).toEqual([]);
  });

  it("says a single node-link file's nodes and links became the Dataset's, in their kinds and relations", () => {
    const dataset = importShelf([
      {
        name: "notes.graph.json",
        json: {
          directed: true,
          graph: {},
          nodes: [
            { id: "a", label: "A", type: "note" },
            { id: "b", label: "B", type: "note" },
            { id: "c", label: "C", type: "tag" },
          ],
          links: [
            { source: "a", target: "b", relation: "cites" },
            { source: "a", target: "c", relation: "tagged" },
          ],
        },
      },
    ]);
    expect(dataset.fileMapping.kinds).toEqual([]);
    expect(fileReading(dataset, 0).keys).toEqual([
      { key: "directed", holds: "true", became: null },
      { key: "graph", holds: "0 keys", became: null },
      { key: "nodes", holds: "3 items", became: "3 nodes, in 2 kinds" },
      { key: "links", holds: "2 items", became: "2 links, in 2 relations" },
    ]);
  });

  it("cuts a long value it holds, and never uses an em dash", () => {
    const dataset = importShelf([
      { name: "long.json", json: { note: "a".repeat(80), nodes: [{ id: "a" }, { id: "b" }], links: [{ source: "a", target: "b" }] } },
    ]);
    const note = fileReading(dataset, 0).keys[0]!;
    expect(note.holds.length).toBe(28);
    expect(note.holds.endsWith("…")).toBe(true);
    for (const file of [0]) {
      for (const entry of fileReading(dataset, file).keys) expect(`${entry.holds} ${entry.became ?? ""}`).not.toContain("\u2014");
    }
  });

  it("gives what each file gave without writing any file out", () => {
    const dataset = importShelf();
    const stringify = JSON.stringify;
    let wholeFiles = 0;
    JSON.stringify = ((value: unknown, ...rest: []) => {
      if (value === dataset.files[0]!.json || value === dataset.files[1]!.json) wholeFiles += 1;
      return stringify(value, ...rest);
    }) as typeof JSON.stringify;
    try {
      expect(fileContributions(dataset).map((file) => file.gave)).toEqual(["5 Board · 5 links", "5 Board · 3 Board set"]);
      fileReading(dataset, 0);
      fileReading(dataset, 1);
    } finally {
      JSON.stringify = stringify;
    }
    expect(wholeFiles).toBe(0);
  });
});

/**
 * Files and Records say the same of one Dataset (#205 review): what a file gave is what the read
 * took from it, as core's reader takes it, not a second reading of the file.
 */
describe("fileReading agrees with the Dataset's Records", () => {
  /** A made-up folder tree: records nested in records through `children`. */
  const SHED = {
    title: "Garden shed",
    items: [
      { id: "f1", name: "Tools", children: [{ id: "f2", name: "Rake" }, { id: "f3", name: "Spade" }, { id: "f4", name: "Hoe" }] },
      { id: "f5", name: "Pots", children: [{ id: "f6", name: "Big pot", shape: [[0, 1], [1, 2]] }, { id: "f7", name: "Small pot" }] },
    ],
  };
  /** Records split by a type field, one type padded with a space and one a number. */
  const THINGS = {
    things: [
      { id: "a", kind: "Tool", name: "Rake" },
      { id: "b", kind: "Tool", name: "Spade" },
      { id: "c", kind: "Tool", name: "Fork" },
      { id: "d", kind: " Tool", name: "Hoe" },
      { id: "e", kind: "Pot", name: "Big" },
      { id: "f", kind: "Pot", name: "Small" },
      { id: "g", kind: "Pot", name: "Tall" },
      { id: "h", kind: "Seed", name: "Bean" },
      { id: "i", kind: "Seed", name: "Pea" },
      { id: "j", kind: 7, name: "Seven" },
    ],
  };

  /** Each of the Dataset's tables, by name, with its count: what its Records tab lists. */
  const recordsOf = (dataset: ReturnType<typeof importShelf>) => {
    const tables = datasetTables(importedRecords(dataset));
    return Object.fromEntries([...tables.kinds, ...tables.relations].map((table) => [table.name, table.count]));
  };

  it("counts nested records as the Dataset holds them, and a field only a child has as left out", () => {
    const dataset = importShelf([{ name: "shed.json", json: SHED }]);
    const records = recordsOf(dataset);
    expect(records).toEqual({ Item: 7, contains: 5 });
    expect(fileContributions(dataset)[0]?.gave).toBe(`${records.Item} Item`);
    expect(fileReading(dataset, 0).keys.find((entry) => entry.key === "items")?.became).toBe(
      `${records.Item} Item and ${records.contains} contains links`,
    );
    expect(fileReading(dataset, 0).leftOut.listsOfLists).toEqual(["shape"]);
  });

  it("counts a split by its trimmed type, a number as no type, as the Dataset holds them", () => {
    const dataset = importShelf([{ name: "things.json", json: THINGS }]);
    const records = recordsOf(dataset);
    expect(records.Tool).toBe(4);
    const gave = fileContributions(dataset)[0]?.gave ?? "";
    const became = fileReading(dataset, 0).keys.find((entry) => entry.key === "things")?.became ?? "";
    for (const [name, count] of Object.entries(records)) {
      expect(gave).toContain(`${count} ${name}`);
      expect(became).toContain(`${count} ${name}`);
    }
    expect(Object.values(records).reduce((sum, count) => sum + count, 0)).toBe(10);
  });
});
