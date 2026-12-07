import { GRAPHIFY_READY_MAPPING, inferBlueprint, type Blueprint } from "@semantra/core";
import { afterEach, describe, expect, it } from "vitest";

import { blueprintMapView, workspaceOverview, type WorkspaceOverviewInput } from "./overviewModel";

// Registers the static connectors, as `main.tsx` does at boot.
import "@/entities/query/lib/connectors";
import type { ConnectorId } from "@/entities/query/lib/connectors";
import { connectorEntries, registerPrivateConnector, type ConnectorEntry } from "@/entities/query/model/connectorEntries";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { datasetRows, type DatasetRowModel } from "@/features/datasets/drawer/datasetRows";
import { datasetCapabilities, offeredCapabilities } from "@/features/datasets/library/capabilities";
import { libraryGroups } from "@/features/datasets/library/libraryEntries";

/**
 * The Workspace overview's view model (#204): the four figures, and what a Dataset's card says
 * about an imported and a live Dataset. What read a Dataset comes from its own record and its
 * entry in the Connector library, so a private Connector is badged only where one is registered.
 */

/** The library as this build has it: the registered Connectors, and the mappings a person saved. */
const library = (saved: Parameters<typeof libraryGroups>[0]["saved"] = []) =>
  libraryGroups({ connectors: connectorEntries(), saved });

const row = (partial: Partial<DatasetRowModel> & Pick<DatasetRowModel, "sourceId" | "name" | "type">): DatasetRowModel => ({
  tone: "#6b8f5e",
  nodeCount: 0,
  linkCount: 0,
  loadQueryId: null,
  loadEnabled: true,
  datasetId: partial.type === "Imported" ? partial.sourceId : null,
  ...partial,
});

const source = (sourceId: string, connectorId: ConnectorId): [string, { connectorId: ConnectorId }] => [
  sourceId,
  { connectorId },
];

/** A code graph: two kinds, a containment and a dependency. */
const CODE: Blueprint = inferBlueprint(
  {
    nodes: [
      { id: "f1", kind: "file", fields: {} },
      { id: "c1", kind: "class", fields: {} },
      { id: "c2", kind: "class", fields: {} },
    ],
    links: [
      { source: "f1", target: "c1", relation: "contains" },
      { source: "f1", target: "c2", relation: "contains" },
      { source: "c1", target: "c2", relation: "calls" },
    ],
  },
  { relationCharacters: { contains: "containment", calls: "dependency" } },
);

const file = (name: string, bytes?: number) => ({ name, json: {}, ...(bytes === undefined ? {} : { bytes }) });

const query = (id: string, extra: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
  ...extra,
});

const input = (partial: Partial<WorkspaceOverviewInput>): WorkspaceOverviewInput => ({
  rows: [],
  sources: new Map(),
  imported: new Map(),
  sceneBlueprints: new Map(),
  library: library(),
  capabilitiesOf: datasetCapabilities,
  isBundledSample: () => false,
  queries: [],
  sequences: [],
  ...partial,
});

/** What each test registered, taken back after it. */
const registered: (() => void)[] = [];
afterEach(() => {
  for (const takeBack of registered.splice(0)) takeBack();
});

describe("workspaceOverview: the four figures", () => {
  it("counts the Datasets by type, and the nodes and links they have in the Scene", () => {
    const { figures, inScene } = workspaceOverview(
      input({
        rows: [
          row({ sourceId: "sample", name: "Sample", type: "Imported", nodeCount: 393, linkCount: 515 }),
          row({ sourceId: "engine", name: "Engine", type: "Imported", nodeCount: 71, linkCount: 174 }),
          row({ sourceId: "wd", name: "Wikidata", type: "Live", nodeCount: 29, linkCount: 45 }),
          row({ sourceId: "empty", name: "Nothing loaded", type: "Imported" }),
        ],
        sources: new Map([source("sample", "imported"), source("engine", "imported"), source("wd", "wikidata"), source("empty", "imported")]),
      }),
    );
    expect(figures).toMatchObject({ datasets: 4, imported: 3, live: 1, hidden: 0, nodes: 493, links: 734 });
    // As the Datasets drawer counts them: the ones with nodes in the Scene.
    expect(inScene).toBe(3);
  });

  it("counts the Queries a person made: not the system's, a transient one or the selection's own row", () => {
    const { figures } = workspaceOverview(
      input({
        queries: [
          query("load-sample", { origin: "user" }),
          query("find-ada", { origin: "user", enabled: false }),
          query("kind-hide:code", { origin: "system" }),
          query("preview", { origin: "user", transient: true }),
          query("selection:current", { origin: "user" }),
        ],
      }),
    );
    expect(figures.queries).toBe(2);
  });

  it("leaves the frozen copies of the Group by out, as Scene Queries lists them but does not count them", () => {
    const copy: NamedQuery = {
      id: "grouping:copy",
      handle: "groupfolder",
      origin: "user",
      producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: false, outline: false },
    };
    const { figures } = workspaceOverview(input({ queries: [query("find-ada", { origin: "user" }), copy] }));
    expect(figures.queries).toBe(1);
  });

  // Final review F9: the figure counts a person's hides, as Scene Queries lists them.
  it("counts a Group hide and an H hide", () => {
    const groupHide = query("group-hide:grouping:copy:src", { origin: "user", action: "hide", role: "selection" } as Partial<NamedQuery>);
    const hHide = query("hide:n1", { origin: "user", action: "hide", role: "selection" } as Partial<NamedQuery>);
    const queries = [query("find-ada", { origin: "user" }), groupHide, hHide];
    const { figures } = workspaceOverview(input({ queries }));
    expect(figures.queries).toBe(3);
  });

  it("counts the Timelines that hold a Block", () => {
    const block = { id: "b1", enables: [] };
    const { figures } = workspaceOverview(input({ sequences: [{ blocks: [block] }, { blocks: [] }, { blocks: [block, block] }] }));
    expect(figures.timelines).toBe(2);
  });

  it("is all zeros for a Scene with nothing in it", () => {
    expect(workspaceOverview(input({}))).toEqual({
      figures: { datasets: 0, imported: 0, live: 0, hidden: 0, nodes: 0, links: 0, queries: 0, timelines: 0 },
      inScene: 0,
      datasets: [],
    });
  });
});

describe("workspaceOverview: an imported Dataset's card", () => {
  const imported = (readWith: { id: string; name: string } | null, files = [file("graph.json")]) =>
    workspaceOverview(
      input({
        rows: [
          row({
            sourceId: "sample",
            name: "Graphify sample",
            type: "Imported",
            tone: "#5d7fa6",
            // The Scene shows part of it; its own counts are the whole Dataset's.
            nodeCount: 2,
            linkCount: 1,
            ownCounts: { files: files.length, nodes: 3, links: 3 },
          }),
        ],
        sources: new Map([source("sample", "imported")]),
        imported: new Map([["sample", { files, readWith, blueprint: CODE }]]),
        isBundledSample: (name) => name === "Graphify sample",
      }),
    ).datasets[0]!;

  it("says what read it with the Connector's own name and badge, its file, its own counts and its Capabilities", () => {
    const card = imported({ id: GRAPHIFY_READY_MAPPING.id, name: GRAPHIFY_READY_MAPPING.name });
    expect(card).toMatchObject({
      sourceId: "sample",
      name: "Graphify sample",
      tone: "#5d7fa6",
      type: "Imported",
      readBy: { how: "connector", by: "reading", name: "Graphify", kind: "official" },
      bundledSample: true,
      hidden: false,
      counts: { nodes: 3, links: 3, kinds: 2, relations: 2 },
    });
    // What a file's Dataset offers, as the library tells a person (#195): no Similar.
    expect(card.capabilities).toEqual(["load", "search", "expand", "path", "match"]);
    expect(card.tools).toEqual([]);
  });

  it("names each file with its size as dropped, and leaves a size nothing noted unsaid", () => {
    const card = imported(null, [file("engine_graph.json", 9_216_331), file("engine_metadata.json")]);
    expect(card.files).toEqual([
      { name: "engine_graph.json", bytes: 9_216_331 },
      { name: "engine_metadata.json", bytes: undefined },
    ]);
  });

  it("draws its own Blueprint: kinds and relations with their counts and what each relation means", () => {
    const { blueprint } = imported(null);
    expect(blueprint.kinds).toEqual([
      { key: "class", name: "class", count: 2 },
      { key: "file", name: "file", count: 1 },
    ]);
    expect(blueprint.relations).toEqual([
      { key: "contains", name: "contains", meaning: "containment", parentEnd: "source", pairs: [{ from: "file", to: "class", count: 2 }] },
      { key: "calls", name: "calls", meaning: "dependency", pairs: [{ from: "class", to: "class", count: 1 }] },
    ]);
  });

  it("badges a private Connector only where one is registered, by the Ready mapping it carries, and shows the Tool it adds", () => {
    const readWith = { id: "acme-export", name: "Acme" };
    // No such Connector here, and none of Your mappings: what read the files is no longer here (#196).
    expect(imported(readWith)).toMatchObject({ readBy: { how: "mapping-gone", name: "Acme" }, tools: [] });

    const acme: ConnectorEntry = {
      id: "acme",
      name: "Acme Bench",
      kind: "private",
      takes: { kind: "files", files: "an Acme export" },
      working: { by: "reading", connectorId: "imported", readyMapping: { ...GRAPHIFY_READY_MAPPING, id: "acme-export", name: "Acme" } },
      library: {
        takes: "Reads an Acme export",
        about: "It reads an Acme export.",
        tools: [{ name: "Bench review", says: "Goes over the bench." }],
      },
    };
    registered.push(registerPrivateConnector(acme));
    const card = workspaceOverview(
      input({
        rows: [row({ sourceId: "engine", name: "Engine", type: "Imported" })],
        sources: new Map([source("engine", "imported")]),
        imported: new Map([["engine", { files: [file("a.json")], readWith, blueprint: CODE }]]),
        library: library(),
      }),
    ).datasets[0]!;
    expect(card.readBy).toEqual({ how: "connector", by: "reading", name: "Acme Bench", kind: "private" });
    expect(card.tools).toEqual([{ name: "Bench review", says: "Goes over the bench." }]);
  });

  it("says files were read with one of Your mappings when a saved mapping read them", () => {
    const saved = { ...GRAPHIFY_READY_MAPPING, id: "workshop", name: "Workshop export" };
    const card = workspaceOverview(
      input({
        rows: [row({ sourceId: "engine", name: "Engine", type: "Imported" })],
        sources: new Map([source("engine", "imported")]),
        imported: new Map([["engine", { files: [file("a.json")], readWith: { id: "workshop", name: "Workshop export" }, blueprint: CODE }]]),
        library: library([saved]),
      }),
    ).datasets[0]!;
    expect(card.readBy).toEqual({ how: "your-mapping", name: "Workshop export" });
    expect(card.tools).toEqual([]);
  });

  // #196: one of Your mappings is renamed and deleted in the library; nothing is read again.
  it("names one of Your mappings by the name it has now, after a rename", () => {
    const saved = { ...GRAPHIFY_READY_MAPPING, id: "saved:workshop", name: "Bench export" };
    const card = workspaceOverview(
      input({
        rows: [row({ sourceId: "engine", name: "Engine", type: "Imported" })],
        sources: new Map([source("engine", "imported")]),
        imported: new Map([["engine", { files: [file("a.json")], readWith: { id: saved.id, name: "Workshop export" }, blueprint: CODE }]]),
        library: library([saved]),
      }),
    ).datasets[0]!;
    expect(card.readBy).toEqual({ how: "your-mapping", name: "Bench export" });
  });

  it("says the files were read with a mapping that no longer exists, by the name it had, once it is deleted", () => {
    const card = workspaceOverview(
      input({
        rows: [row({ sourceId: "engine", name: "Engine", type: "Imported" })],
        sources: new Map([source("engine", "imported")]),
        imported: new Map([["engine", { files: [file("a.json")], readWith: { id: "saved:workshop", name: "Workshop export" }, blueprint: CODE }]]),
        library: library([]),
      }),
    ).datasets[0]!;
    expect(card.readBy).toEqual({ how: "mapping-gone", name: "Workshop export" });
    // It still has its files and its Blueprint: it stays as it was read.
    expect(card.files).toEqual([{ name: "a.json", bytes: undefined }]);
    expect(card.counts.kinds).toBe(2);
  });

  it("says its Mapping was inferred when no Ready mapping read it", () => {
    expect(imported(null).readBy).toEqual({ how: "inferred" });
  });

  it("says nothing about what read it, and lists no files, once its files are gone from this tab", () => {
    const card = workspaceOverview(
      input({
        rows: [row({ sourceId: "gone", name: "Dropped last week", type: "Imported" })],
        sources: new Map([source("gone", "imported")]),
      }),
    ).datasets[0]!;
    expect(card).toMatchObject({
      type: "Imported",
      readBy: null,
      files: [],
      counts: { nodes: 0, links: 0, kinds: 0, relations: 0 },
    });
    expect(card.blueprint.kinds).toEqual([]);
  });
});

describe("workspaceOverview: a live Dataset's card", () => {
  const fetched = inferBlueprint({
    nodes: [
      { id: "ada", kind: "human", fields: {} },
      { id: "byron", kind: "human", fields: {} },
      { id: "london", kind: "city", fields: {} },
    ],
    links: [
      { source: "ada", target: "byron", relation: "child of" },
      { source: "ada", target: "london", relation: "place of birth" },
    ],
  });
  const card = workspaceOverview(
    input({
      rows: [row({ sourceId: "wd", name: "Wikidata", type: "Live", nodeCount: 3, linkCount: 2 })],
      sources: new Map([source("wd", "wikidata")]),
      sceneBlueprints: new Map([["wd", fetched]]),
    }),
  ).datasets[0]!;

  it("is fetched by its Connector, has no files, and counts what was fetched so far", () => {
    expect(card).toMatchObject({
      type: "Live",
      readBy: { how: "connector", by: "fetching", name: "Wikidata", kind: "official" },
      files: [],
      bundledSample: false,
      counts: { nodes: 3, links: 2, kinds: 2, relations: 2 },
    });
  });

  it("draws the Blueprint of what the Scene holds of it", () => {
    expect(card.blueprint.kinds.map((kind) => [kind.name, kind.count])).toEqual([
      ["human", 2],
      ["city", 1],
    ]);
    expect(card.blueprint.relations.map((relation) => relation.name).sort()).toEqual(["child of", "place of birth"]);
  });

  it("offers the Capabilities the library tells a person its Connector has, in the chips' order", () => {
    expect(card.capabilities).toEqual(offeredCapabilities("wikidata"));
    expect(card.capabilities).toContain("search");
    expect(card.capabilities).toContain("semantic");
  });
});

describe("workspaceOverview: live is one fact", () => {
  /** The rows as the drawer builds them, from the real source records. */
  const rowsOf = (sources: Parameters<typeof datasetRows>[0]["sources"], nodes: Record<string, number>) =>
    datasetRows({ sources, queries: [], nodeCounts: new Map(Object.entries(nodes)), linkCounts: new Map() });

  const attached = (sourceId: string, sourceName: string, connectorId: ConnectorId) =>
    [sourceId, { sourceId, sourceName, connectorId, status: "loaded" as const, spawnedKinds: new Set<string>() }] as const;

  it("is Live for a Connector that fetches", () => {
    const sources = new Map([attached("wd", "Wikidata", "wikidata")]);
    const rows = rowsOf(sources, { wd: 3 });
    expect(rows.map((one) => one.type)).toEqual(["Live"]);

    const { figures, datasets } = workspaceOverview(input({ rows, sources }));
    expect(datasets.map(({ name, type, readBy, files }) => ({ name, type, readBy, files }))).toEqual([
      { name: "Wikidata", type: "Live", readBy: { how: "connector", by: "fetching", name: "Wikidata", kind: "official" }, files: [] },
    ]);
    // And the strip counts what the cards say.
    expect(figures).toMatchObject({ datasets: 1, imported: 0, live: 1 });
  });

  it("is Imported for a Dataset read from files, whatever read them", () => {
    const sources = new Map([attached("sample", "Sample", "imported")]);
    const { figures, datasets } = workspaceOverview(
      input({
        rows: rowsOf(sources, { sample: 3 }),
        sources,
        imported: new Map([["sample", { files: [file("graph.json", 512)], readWith: null, blueprint: CODE }]]),
      }),
    );
    expect(datasets[0]).toMatchObject({ type: "Imported", readBy: { how: "inferred" }, files: [{ name: "graph.json", bytes: 512 }] });
    expect(figures).toMatchObject({ imported: 1, live: 0 });
  });
});

describe("workspaceOverview: a hidden Dataset", () => {
  const overview = workspaceOverview(
    input({
      rows: [
        row({ sourceId: "sample", name: "Sample", type: "Imported", nodeCount: 393, linkCount: 515 }),
        // Hidden with its eye: its load Query is off, and none of it is in the Scene.
        row({
          sourceId: "engine",
          name: "Engine",
          type: "Imported",
          loadEnabled: false,
          ownCounts: { files: 2, nodes: 71, links: 174 },
        }),
      ],
      sources: new Map([source("sample", "imported"), source("engine", "imported")]),
    }),
  );

  it("is marked hidden, and keeps its own counts", () => {
    expect(overview.datasets.map(({ name, hidden }) => [name, hidden])).toEqual([
      ["Sample", false],
      ["Engine", true],
    ]);
    expect(overview.datasets[1]!.counts).toMatchObject({ nodes: 71, links: 174 });
  });

  it("is counted as hidden in the strip, whose nodes are the ones in the Scene", () => {
    expect(overview.figures).toMatchObject({ datasets: 2, hidden: 1, nodes: 393, links: 515 });
    expect(overview.inScene).toBe(1);
  });
});

describe("blueprintMapView", () => {
  it("names nodes without a kind and links without a relation in words", () => {
    const view = blueprintMapView(
      inferBlueprint({
        nodes: [
          { id: "a", fields: {} },
          { id: "b", fields: {} },
        ],
        links: [{ source: "a", target: "b" }],
      }),
      "Notes",
    );
    expect(view.title).toBe("Notes");
    expect(view.kinds).toEqual([{ key: "", name: "Node", count: 2 }]);
    expect(view.relations.map((relation) => [relation.key, relation.name])).toEqual([["", "link"]]);
  });
});
