import { GITHUB_READY_MAPPING, GRAPHIFY_READY_MAPPING, type ReadyMapping } from "@semantra/core";
import { describe, expect, it } from "vitest";

// Boot-time registration, as main.tsx does it: an entry's Capabilities are its code connector's.
import "@/entities/query/lib/connectors";

import {
  entryBlueprint,
  entryCapabilities,
  entryDatasets,
  entryDatasetsInScene,
  entryReadyMapping,
  entryReads,
  entryTakes,
  entryTools,
  libraryConnectorId,
  libraryEntryById,
  libraryEntryCount,
  libraryEntryReading,
  libraryGroups,
  libraryMappingId,
  type LibraryEntry,
} from "./libraryEntries";

import type { ConnectorId } from "@/entities/query/model/connector";
import { connectorEntries, type ConnectorEntry } from "@/entities/query/model/connectorEntries";
import type { DatasetRowModel } from "@/features/datasets/drawer/datasetRows";

/**
 * The Connector library's groups (#195): what is listed, in which group and in what order. A test
 * run registers no private Connector, so the entries start as a public build's; a private or a Pro
 * one here is made up.
 */

const official = (id: string): ConnectorEntry => connectorEntries().find((entry) => entry.id === id)!;

/** A private Connector that reads files, as a pack would register it. */
const PRIVATE: ConnectorEntry = {
  id: "made-up-private",
  name: "Workshop",
  kind: "private",
  takes: { kind: "files", files: "a workshop export" },
  working: {
    by: "reading",
    connectorId: "imported",
    readyMapping: { ...GRAPHIFY_READY_MAPPING, id: "workshop", name: "Workshop" },
  },
  library: {
    takes: "Reads a workshop export",
    about: "One file from the workshop.",
    notOffered: "A workshop export stores no meaning.",
    tools: [{ name: "Bench review", says: "Goes over the bench." }],
  },
};

/**
 * No Connector is marked Pro yet (#197): a made-up one, to check the rules. It fetches through a
 * made-up code connector this build does not register, so no Dataset in the Scene is its.
 */
const PRO: ConnectorEntry = {
  id: "made-up-pro",
  name: "Archive",
  kind: "pro",
  takes: { kind: "url" },
  working: { by: "fetching", connectorId: "archive" as ConnectorId },
  library: { takes: "Fetches from an archive", about: "A running archive." },
};

const MINE: ReadyMapping = {
  id: "saved:1",
  name: "Supplier list",
  shape: [{ keys: ["suppliers", "materials", "plants"] }],
  mapping: GRAPHIFY_READY_MAPPING.mapping,
  summary: { kinds: [{ name: "Supplier" }], relations: [] },
};

/** A production build for a visitor without Pro, with the made-up private Connector made available. */
const BUILD_WITH_PRIVATE = { development: false, hasPro: false, privateConnectors: [PRIVATE.id] };
/** The same build without it. */
const PUBLIC_BUILD = { development: false, hasPro: false, privateConnectors: [] };

const everything = [...connectorEntries(), PRIVATE, PRO];
const shape = (input: Parameters<typeof libraryGroups>[0]) =>
  libraryGroups(input).map((group) => [group.id, group.entries.map((entry) => entry.name)]);

describe("the Connector library's groups", () => {
  it("are Official, Private, Pro connectors and Your mappings, in that order", () => {
    expect(shape({ connectors: everything, saved: [MINE], availability: BUILD_WITH_PRIVATE })).toEqual([
      ["official", ["Graphify", "Corpus", "Lean", "Wikidata", "Obsidian", "GitHub", "TrustGraph"]],
      ["private", ["Workshop"]],
      ["pro", ["Archive"]],
      ["mine", ["Supplier list"]],
    ]);
  });

  it("list the Connectors that read files before the ones that fetch", () => {
    // The entries are written in the order a drop tries them; the library lists what is dropped first.
    expect(connectorEntries().map((entry) => entry.name)).toEqual(["Wikidata", "Graphify", "Corpus", "Lean", "Obsidian", "GitHub", "TrustGraph"]);
    // GitHub reads what it fetched with a Ready mapping, but nobody drops it: it is listed with the ones that fetch.
    expect(shape({ connectors: connectorEntries(), saved: [] })[0]).toEqual([
      "official",
      ["Graphify", "Corpus", "Lean", "Wikidata", "Obsidian", "GitHub", "TrustGraph"],
    ]);
  });

  it("leave out a private Connector that is not available here, and its group with it", () => {
    const groups = libraryGroups({ connectors: everything, saved: [MINE], availability: PUBLIC_BUILD });
    expect(groups.map((group) => group.id)).toEqual(["official", "pro", "mine"]);
    expect(JSON.stringify(groups)).not.toContain("Workshop");
    expect(libraryEntryById(groups, libraryConnectorId(PRIVATE.id))).toBeUndefined();
  });

  it("show a Pro connector locked without Pro, and unlocked with it", () => {
    const pro = (hasPro: boolean) =>
      libraryEntryById(
        libraryGroups({ connectors: everything, saved: [], availability: { ...PUBLIC_BUILD, hasPro } }),
        libraryConnectorId(PRO.id),
      );
    expect(pro(false)).toMatchObject({ type: "connector", group: "pro", locked: true });
    expect(pro(true)).toMatchObject({ type: "connector", group: "pro", locked: false });
  });

  it("leave out the Pro group while no Connector is Pro, as the entries are today", () => {
    expect(connectorEntries().some((entry) => entry.kind === "pro")).toBe(false);
    expect(libraryGroups({ connectors: connectorEntries(), saved: [], availability: PUBLIC_BUILD }).map((group) => group.id)).toEqual([
      "official",
      "mine",
    ]);
  });

  it("always end with Your mappings, newest first, even with none saved", () => {
    const older: ReadyMapping = { ...MINE, id: "saved:0", name: "Older" };
    expect(shape({ connectors: connectorEntries(), saved: [MINE, older] }).at(-1)).toEqual(["mine", ["Supplier list", "Older"]]);
    expect(shape({ connectors: connectorEntries(), saved: [] }).at(-1)).toEqual(["mine", []]);
  });

  it("count every entry, and give a Connector and a mapping ids that cannot meet", () => {
    const groups = libraryGroups({ connectors: everything, saved: [MINE], availability: BUILD_WITH_PRIVATE });
    expect(libraryEntryCount(groups)).toBe(10);
    expect(libraryConnectorId("x")).not.toBe(libraryMappingId("x"));
    expect(libraryEntryById(groups, libraryMappingId(MINE.id))?.name).toBe("Supplier list");
    expect(libraryEntryById(groups, null)).toBeUndefined();
  });
});

describe("what the library says of an entry", () => {
  const groups = libraryGroups({ connectors: everything, saved: [MINE], availability: BUILD_WITH_PRIVATE });
  const entry = (id: string): LibraryEntry => libraryEntryById(groups, id)!;
  const graphify = entry(libraryConnectorId("graphify"));
  const wikidata = entry(libraryConnectorId("wikidata"));
  const github = entry(libraryConnectorId("github"));
  const workshop = entry(libraryConnectorId(PRIVATE.id));
  const mine = entry(libraryMappingId(MINE.id));

  it("comes from the entry itself: what it takes, and the Tools it adds", () => {
    expect(entryTakes(workshop)).toEqual({ takes: "Reads a workshop export", about: "One file from the workshop." });
    expect(entryTools(workshop)).toEqual([{ name: "Bench review", says: "Goes over the bench." }]);
    expect(entryTools(graphify)).toEqual([]);
    expect(entryTakes(graphify).takes).toBe(official("graphify").library?.takes);
  });

  it("says what a Connector takes from its entry's `takes` when the entry brings no words of its own", () => {
    const { library: _library, ...bare } = PRIVATE;
    const plain = (connector: ConnectorEntry) =>
      entryTakes(libraryGroups({ connectors: [connector], saved: [], availability: { development: true } })[0]!.entries[0]!);
    expect(plain(bare)).toEqual({ takes: "Reads a workshop export", about: "It reads a workshop export." });
    expect(plain({ ...bare, takes: { kind: "search" } }).takes).toBe("Fetches. Search to start");
    expect(plain({ ...bare, takes: { kind: "url" } }).takes).toBe("Fetches from an address");
    expect(entryTools(libraryGroups({ connectors: [bare], saved: [], availability: { development: true } })[0]!.entries[0]!)).toEqual([]);
  });

  it("says what one of Your mappings takes from the shape it fits", () => {
    expect(entryTakes(mine)).toEqual({
      takes: "Reads a file with suppliers, materials, and plants",
      about: "One file with suppliers, materials, and plants at the top.",
    });
    const two = libraryGroups({ connectors: [], saved: [{ ...MINE, shape: [{ keys: ["a"] }, { keys: ["b"] }] }] })[0]!.entries[0]!;
    expect(entryTakes(two)).toEqual({ takes: "Reads 2 files", about: "2 files, dropped together." });
  });

  it("draws a reading entry's Blueprint from its Ready mapping's summary", () => {
    expect(entryBlueprint(graphify)).toEqual({ summary: GRAPHIFY_READY_MAPPING.summary });
    expect(entryBlueprint(mine)).toEqual({ summary: MINE.summary });
    expect(entryReads(graphify)).toBe(true);
    expect(entryReads(mine)).toBe(true);
  });

  it("draws a fetching Connector's Blueprint from the sample its entry carries, and says it is one", () => {
    const blueprint = entryBlueprint(wikidata)!;
    expect(entryReads(wikidata)).toBe(false);
    expect(blueprint.sample).toMatch(/^A sample\./);
    expect(blueprint.summary.kinds.map((kind) => kind.name)).toEqual(["human", "organization", "place", "work"]);
    // A summary's own order: by name.
    const names = blueprint.summary.relations.map((relation) => relation.name);
    expect(names).toEqual([...names].sort());
  });

  it("draws GitHub's Blueprint from the Ready mapping it reads what it fetched with, and gives it no drop zone", () => {
    expect(entryBlueprint(github)).toEqual({ summary: GITHUB_READY_MAPPING.summary });
    expect(entryReadyMapping(github)).toBeNull();
    expect(entryReads(github)).toBe(false);
  });

  it("has no Blueprint to draw for a mapping saved before summaries were kept", () => {
    const { summary: _summary, ...bare } = MINE;
    const old = libraryGroups({ connectors: [], saved: [bare] })[0]!.entries[0]!;
    expect(entryBlueprint(old)).toBeNull();
  });

  it("gives an entry the Capabilities of the code connector it works through, and a mapping those of a file", () => {
    expect(entryCapabilities(graphify)).toEqual(["load", "search", "expand", "path", "match"]);
    expect(entryCapabilities(workshop)).toEqual(entryCapabilities(graphify));
    expect(entryCapabilities(mine)).toEqual(entryCapabilities(graphify));
    expect(entryCapabilities(wikidata)).toEqual(["search", "expand", "path", "match", "semantic"]);
  });

  it("finds what read a Dataset: the Connector or mapping by its Ready mapping, a Live one by its code connector", () => {
    expect(libraryEntryReading(groups, { readyMappingId: "graphify", connectorId: "imported" })).toBe(graphify);
    expect(libraryEntryReading(groups, { readyMappingId: "workshop", connectorId: "imported" })).toBe(workshop);
    expect(libraryEntryReading(groups, { readyMappingId: MINE.id, connectorId: "imported" })).toBe(mine);
    expect(libraryEntryReading(groups, { connectorId: "wikidata" })).toBe(wikidata);
    expect(libraryEntryReading(groups, { readyMappingId: "github", connectorId: "imported" })).toBe(github);
    // Read as the data suggests: nothing in the library read it.
    expect(libraryEntryReading(groups, { readyMappingId: null, connectorId: "imported" })).toBeUndefined();
    expect(libraryEntryReading(groups, { readyMappingId: "saved:gone", connectorId: "imported" })).toBeUndefined();
  });
});

describe("which Datasets and files an entry accounts for (#195)", () => {
  const groups = libraryGroups({ connectors: everything, saved: [MINE], availability: BUILD_WITH_PRIVATE });
  const entry = (id: string): LibraryEntry => libraryEntryById(groups, id)!;

  const row = (
    sourceId: string,
    name: string,
    read?: { readWith: { id: string; name: string } | null; fileNames: string[] },
  ): DatasetRowModel => ({
    sourceId,
    name,
    type: read ? "Imported" : "Live",
    tone: "#6b8f5e",
    nodeCount: 1,
    linkCount: 0,
    loadQueryId: null,
    loadEnabled: true,
    datasetId: read ? sourceId : null,
    ...read,
  });

  // The Scene, in arrival order.
  const rows = [
    row("imported-code", "Codebase", { readWith: { id: "graphify", name: "Graphify" }, fileNames: ["graph.json"] }),
    row("wd-1", "Wikidata"),
    row("imported-bench", "Bench", { readWith: { id: "workshop", name: "Workshop" }, fileNames: ["bench_a.json", "bench_b.json"] }),
    row("imported-docs", "Docs", { readWith: { id: "graphify", name: "Graphify" }, fileNames: ["docs.graph.json", "more.graph.json"] }),
    row("imported-notes", "Notes", { readWith: null, fileNames: ["notes.json"] }),
    row("imported-suppliers", "Suppliers", { readWith: { id: MINE.id, name: MINE.name }, fileNames: ["suppliers.json"] }),
    // Restored from a saved Scene: its files are not loaded in this session, so nothing says what read it.
    row("imported-old", "Old"),
    // Fetched from GitHub and kept as a file its Ready mapping read.
    row("imported-repo", "Repo", { readWith: { id: "github", name: "GitHub" }, fileNames: ["github.json"] }),
  ];
  const connectors = new Map([
    ["imported-code", { connectorId: "imported" as const }],
    ["wd-1", { connectorId: "wikidata" as const }],
    ["imported-bench", { connectorId: "imported" as const }],
    ["imported-docs", { connectorId: "imported" as const }],
    ["imported-notes", { connectorId: "imported" as const }],
    ["imported-suppliers", { connectorId: "imported" as const }],
    ["imported-old", { connectorId: "imported" as const }],
    ["imported-repo", { connectorId: "imported" as const }],
  ]);
  const of = (id: string) => entryDatasets(entry(id), rows, connectors);

  it("lists, for a Connector that reads files, each Dataset its Ready mapping read, with its files by name, in the Scene's order", () => {
    expect(of(libraryConnectorId("graphify"))).toEqual([
      { sourceId: "imported-code", name: "Codebase", fileNames: ["graph.json"], nodeCount: 1 },
      { sourceId: "imported-docs", name: "Docs", fileNames: ["docs.graph.json", "more.graph.json"], nodeCount: 1 },
    ]);
    expect(of(libraryConnectorId(PRIVATE.id))).toEqual([
      { sourceId: "imported-bench", name: "Bench", fileNames: ["bench_a.json", "bench_b.json"], nodeCount: 1 },
    ]);
  });

  it("lists, for one of Your mappings, the Datasets read with it", () => {
    expect(of(libraryMappingId(MINE.id))).toEqual([
      { sourceId: "imported-suppliers", name: "Suppliers", fileNames: ["suppliers.json"], nodeCount: 1 },
    ]);
  });

  it("lists, for a Connector that fetches, the Datasets fetched through it, which have no files", () => {
    expect(of(libraryConnectorId("wikidata"))).toEqual([{ sourceId: "wd-1", name: "Wikidata", fileNames: [], nodeCount: 1 }]);
  });

  it("lists, for a Connector that fetches and reads what it fetched (GitHub), only the Datasets its Ready mapping read", () => {
    expect(of(libraryConnectorId("github"))).toEqual([
      { sourceId: "imported-repo", name: "Repo", fileNames: ["github.json"], nodeCount: 1 },
    ]);
  });

  it("counts as in the Scene only the ones with nodes there: not one hidden with its eye, nor one with nothing fetched yet", () => {
    const hidden = { ...row("imported-code", "Codebase", { readWith: { id: "graphify", name: "Graphify" }, fileNames: ["graph.json"] }), nodeCount: 0, loadEnabled: false };
    const shown = row("imported-docs", "Docs", { readWith: { id: "graphify", name: "Graphify" }, fileNames: ["docs.graph.json"] });
    const unfetched = { ...row("wd-1", "Wikidata"), nodeCount: 0 };
    const graphify = entryDatasets(entry(libraryConnectorId("graphify")), [hidden, shown, unfetched], connectors);
    // Both are its Datasets, with their files: a hidden one's files are still read with it.
    expect(graphify.map((dataset) => dataset.sourceId)).toEqual(["imported-code", "imported-docs"]);
    expect(entryDatasetsInScene(graphify)).toBe(1);
    const wikidata = entryDatasets(entry(libraryConnectorId("wikidata")), [hidden, shown, unfetched], connectors);
    expect(wikidata).toHaveLength(1);
    expect(entryDatasetsInScene(wikidata)).toBe(0);
  });

  it("lists a Dataset read by inference under no entry: no Connector and no mapping read it", () => {
    const listed = groups.flatMap((group) => group.entries).flatMap((candidate) => entryDatasets(candidate, rows, connectors));
    expect(listed.map((dataset) => dataset.sourceId)).not.toContain("imported-notes");
    // Nor one whose files are not loaded: what read it is not known here.
    expect(listed.map((dataset) => dataset.sourceId)).not.toContain("imported-old");
    // Every other Dataset is accounted for by exactly one entry.
    expect(listed.map((dataset) => dataset.sourceId).sort()).toEqual(
      ["imported-bench", "imported-code", "imported-docs", "imported-repo", "imported-suppliers", "wd-1"].sort(),
    );
  });

  it("lists nothing for an entry that read nothing in this Scene", () => {
    expect(entryDatasets(entry(libraryConnectorId("graphify")), [], new Map())).toEqual([]);
    expect(of(libraryConnectorId(PRO.id))).toEqual([]);
  });
});
