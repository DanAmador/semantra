import { execFileSync } from "node:child_process";
import { existsSync, openAsBlob } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { LEAN_USE_RELATIONS } from "@semantra/core";
import { beforeEach, describe, expect, it } from "vitest";

import { importGraphFile } from "./importGraph";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { TOP_LEVEL_MAX_NODES, type ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { leanDocsAction, leanWikidataAction } from "@/entities/query/lib/importedConnector/nodeActions";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { resetMappingOf } from "@/features/datasets/model/datasetCorrections";
import { mappingView } from "@/features/datasets/mapping/mappingView";
import { importedRecords } from "@/features/datasets/records/datasetRecords";
import { buildNodePropertyTriples } from "@/features/scene/panels/modules/NodeDetails/nodePropertyTriples";
import { queryClient } from "@/shared/api/queryClient";

/**
 * #268: a dropped Lean proof map (NDJSON) is read into the compact index, a slice at a time, and every
 * query answers from it: only the nodes an answer returns are made. Three files: a small one in the
 * export's format, a generated one big enough to open on its top level, and the real 50k Mathlib cut
 * the export writes (`tools/lean-proofmap/export.sh`), skipped with a note when it is absent.
 */

const brain = () => useGraphStore.getState().brain.graph;

const ndjson = (records: readonly object[]): string => records.map((record) => JSON.stringify(record)).join("\n");

/** A proof map in the export's format (tools/lean-proofmap/README.md). */
const SMALL = ndjson([
  { t: "meta", source: "mathlib4", cut: "test" },
  { t: "topic", id: "folder:Mathlib", label: "Mathlib", parent: null, source: "folders" },
  { t: "topic", id: "folder:Mathlib.Logic", label: "Logic", parent: "folder:Mathlib", source: "folders" },
  { t: "topic", id: "overview:Logic/Negation", label: "negation", parent: null, source: "overview" },
  { t: "decl", id: 0, kind: "theorem", module: "Mathlib.Logic.Basic", name: "not_not", doc: "Double negation.", url: "u0" },
  { t: "module", name: "Mathlib.Logic.Basic", folder: "folder:Mathlib.Logic", imports: ["Mathlib.Logic.Core"] },
  { t: "module", name: "Mathlib.Logic.Core", folder: "folder:Mathlib.Logic", imports: [] },
  { t: "decl", id: 1, kind: "def", module: "Mathlib.Logic.Core", name: "Not", doc: null, url: "u1" },
  { t: "decl", id: 2, kind: "theorem", module: "Mathlib.Logic.Basic", name: "Classical.em", doc: null, url: "u2" },
  { t: "decl", id: 3, kind: "theorem", module: "Mathlib.Logic.Basic", name: "by_contra", doc: null, url: "u3" },
  { t: "uses", id: 0, stmt: [1], proof: [1, 2], ex: [1] },
  { t: "uses", id: 3, stmt: [], proof: [2], ex: [] },
  { t: "link", rel: "topic", topic: "overview:Logic/Negation", label: "negation", decl: "Not" },
]);

const DECLS = 20_000;
const FOLDERS = 20;
const MODULES = 400;

/**
 * A proof map big enough to open on its top level: one `Mathlib` folder of 20 folders, 400 modules,
 * 20,000 declarations, each using the two before it and one far back.
 */
const generated = (): string => {
  const records: object[] = [{ t: "meta", cut: "generated" }, { t: "topic", id: "folder:Mathlib", label: "Mathlib", parent: null }];
  for (let folder = 0; folder < FOLDERS; folder += 1) {
    records.push({ t: "topic", id: `folder:Mathlib.F${folder}`, label: `F${folder}`, parent: "folder:Mathlib" });
  }
  for (let module = 0; module < MODULES; module += 1) {
    records.push({ t: "module", name: `Mathlib.F${module % FOLDERS}.M${module}`, folder: `folder:Mathlib.F${module % FOLDERS}`, imports: [] });
  }
  for (let decl = 0; decl < DECLS; decl += 1) {
    const module = decl % MODULES;
    records.push({ t: "decl", id: decl, kind: decl % 3 === 0 ? "def" : "theorem", name: `Gen.d${decl}`, module: `Mathlib.F${module % FOLDERS}.M${module}` });
    if (decl > 2) records.push({ t: "uses", id: decl, stmt: [decl - 1], proof: [decl - 2, decl % 97], ex: [decl - 1] });
  }
  return ndjson(records);
};

/** A file as the drop hands a proof map over: its File, never its text (`readGraphFile`). */
const dropped = (name: string, blob: Blob) => ({ name, text: "", bytes: blob.size, blob });

const drop = async (name: string, text: string): Promise<ImportedDataset> => {
  const imported = await importGraphFile(dropped(name, new Blob([text])));
  return getImportedDataset(imported.sourceId)!;
};

const remoteQueriesOf = (sourceId: string): NamedQuery[] =>
  useNamedQueryStore
    .getState()
    .queries.filter((query) => query.producer.kind === "remote" && query.producer.plan.sourceId === sourceId);

const wholeLoadsOf = (sourceId: string): NamedQuery[] =>
  remoteQueriesOf(sourceId).filter(
    (query) => query.producer.kind === "remote" && query.producer.plan.operation.kind === "load" && !query.producer.plan.operation.within,
  );

/** The connector's search for `query`, then its first hit run as the palette runs it. */
const searchAndBring = async (dataset: ImportedDataset, query: string) => {
  const hits = await importedConnector.searchEntities({
    query,
    signal: new AbortController().signal,
    source: { sourceId: dataset.id, sourceName: dataset.name },
  });
  expect(hits.length).toBeGreaterThan(0);
  await runQueryCommand(hits[0]!.commands[0] as QueryCommand, { sourceId: dataset.id });
  return hits;
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useCommandPaletteStore.getState().close();
  queryClient.clear();
});

describe("a declaration with a Wikidata id in a small proof map (#280)", () => {
  const WITH_ID = ndjson([
    { t: "meta", source: "mathlib4", cut: "test" },
    { t: "topic", id: "folder:Mathlib", label: "Mathlib", parent: null, source: "folders" },
    { t: "module", name: "Mathlib.Logic.Basic", folder: "folder:Mathlib", imports: [] },
    { t: "decl", id: 0, kind: "theorem", module: "Mathlib.Logic.Basic", name: "not_not", doc: null, url: "u0" },
    { t: "link", rel: "wikidata", decl: "not_not", qid: "Q189136", key: "k" },
  ]);

  it("offers Open on Wikidata at its address and keeps the bare id out of the property list", async () => {
    const dataset = await drop("wikidata-proofmap.ndjson", WITH_ID);
    const node = brain().getNodeAttributes(importedSceneId(dataset.id, "not_not"))!;
    expect(leanWikidataAction.appliesTo?.(node)).toBe(true);
    expect(leanWikidataAction.href?.(node)).toBe("https://www.wikidata.org/wiki/Q189136");
    expect(leanDocsAction.appliesTo?.(node)).toBe(true);
    const triples = buildNodePropertyTriples(node.id, node as unknown as Record<string, unknown>, node.type, { classes: {}, datatypeProperties: {} });
    expect(triples.some((triple) => /^Q\d+$/.test(triple.value ?? "") || (triple.value ?? "").includes("mathlib4_docs"))).toBe(false);
  });
});

describe("a small dropped proof map", () => {
  it("is read into the compact index with the proof map's own kinds and relations, and drawn whole", async () => {
    const dataset = await drop("tiny-proofmap.ndjson", SMALL);
    expect(dataset.name).toBe("tiny-proofmap");
    // 3 topics, 2 modules, 4 declarations.
    expect(dataset.stats.nodeCount).toBe(9);
    expect(dataset.blueprint.relations.find((relation) => relation.name === "in")).toMatchObject({
      character: "containment",
      parentEnd: "target",
    });
    expect(dataset.blueprint.kinds.map((kind) => kind.name).sort()).toEqual(["def", "module", "theorem", "topic"]);
    // Small: drawn whole, as any small file is.
    expect(brain().order).toBe(9);
    const notNot = brain().getNodeAttributes(importedSceneId(dataset.id, "not_not"))!;
    expect(notNot.type).toBe("theorem");
    expect(notNot.properties?.externalId).toBe("not_not");
    // A use is named by where it appears: is about (its statement names it), proves with (only its proof).
    const uses = brain()
      .outEdges(importedSceneId(dataset.id, "not_not"))
      .map((edge) => `${brain().getEdgeAttributes(edge)!.type} ${brain().target(edge)}`)
      .sort();
    expect(uses).toEqual([
      `in ${importedSceneId(dataset.id, "module:Mathlib.Logic.Basic")}`,
      `is about ${importedSceneId(dataset.id, "Not")}`,
      `proves with ${importedSceneId(dataset.id, "Classical.em")}`,
    ]);
    // Whether it was named outright is a field on the link, not part of its name.
    const explicitOf = (target: string) =>
      brain()
        .outEdges(importedSceneId(dataset.id, "not_not"))
        .filter((edge) => brain().target(edge) === importedSceneId(dataset.id, target))
        .map((edge) => brain().getEdgeAttributes(edge)!.properties?.explicit);
    expect(explicitOf("Not")).toEqual([true]);
    expect(explicitOf("Classical.em")).toEqual([false]);
    expect(explicitOf("module:Mathlib.Logic.Basic")).toEqual([undefined]);
  });

  it("answers a path, a match and a lookup from the index", async () => {
    const dataset = await drop("tiny-proofmap.ndjson", SMALL);
    const plan = (operation: object) =>
      importedConnector.executeRemoteQuery({
        kind: "remote",
        connectorId: importedConnector.id,
        sourceId: dataset.id,
        sourceName: dataset.name,
        operation: operation as never,
      });
    const path = await plan({ kind: "path", sources: [{ id: "by_contra", label: "by_contra" }], targets: [{ id: "Not", label: "Not" }] });
    // Three hops either way round: through what both use, or through the module they share.
    const route = path.payload.nodes.map((node) => node.label);
    expect([route[0], route.at(-1), route.length]).toEqual(["by_contra", "Not", 4]);
    expect(path.payload.links).toHaveLength(3);

    const theorems = await plan({ kind: "match", type: { id: "", label: "theorem" }, predicates: [], limit: 10 });
    expect(theorems.payload.nodes.map((node) => node.label).sort()).toEqual(["Classical.em", "by_contra", "not_not"]);

    const around = await plan({ kind: "lookup", entity: { id: "Classical.em", label: "Classical.em" }, depth: 1, direction: "in", limit: 80 });
    expect(around.payload.nodes.map((node) => node.label).sort()).toEqual(["Classical.em", "by_contra", "not_not"]);
  });

  it("lands on the same Dataset when dropped again, and is never read with a mapping nor stored as a copy", async () => {
    const first = await drop("tiny-proofmap.ndjson", SMALL);
    const again = await drop("tiny-proofmap.ndjson", SMALL);
    expect(again.id).toBe(first.id);
    expect(useImportedDatasetStore.getState().datasets.size).toBe(1);
    // Its Mapping is the proof map's own, so the Mapping panel has nothing to correct.
    expect(resetMappingOf(first.files, first.readWith?.id)).toEqual(first.fileMapping);
    expect(mappingView(first, first.fileMapping).changeCount).toBe(0);
    await expect(importGraphFile(dropped("tiny-proofmap.ndjson", new Blob([SMALL])), { readWith: "graphify" })).rejects.toThrow(
      /read as the exporter wrote it|no longer here/,
    );
  });

  it("says which line is not JSON", async () => {
    await expect(drop("broken.ndjson", '{"t":"meta"}\n{oops')).rejects.toThrow(
      `Couldn't import "broken.ndjson". This file can't be read as a proof map: Line 2 is not valid JSON.`,
    );
    expect(useImportedDatasetStore.getState().datasets.size).toBe(0);
  });
});

describe("a big dropped proof map (#268)", () => {
  it("opens on its top level, and search, expand and the Data table make only what they show", async () => {
    const dataset = await drop("generated-proofmap.ndjson", generated());
    const total = 1 + FOLDERS + MODULES + DECLS;
    expect(dataset.index.compact.nodeCount).toBe(total);

    // The top level: the Mathlib folder and its 20 folders, with how much each holds; nothing drawn whole.
    expect(brain().order).toBe(1 + FOLDERS);
    expect(brain().getNodeAttributes(importedSceneId(dataset.id, "folder:Mathlib"))!.properties?.members).toBe(total - 1);
    expect(wholeLoadsOf(dataset.id)).toHaveLength(0);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    const madeAtTop = dataset.index.compact.madeCount;
    expect(madeAtTop).toBeLessThan(100);

    // A search finds a declaration that is not drawn and brings it in.
    await searchAndBring(dataset, "Gen.d12345");
    const found = importedSceneId(dataset.id, "Gen.d12345");
    expect(brain().hasNode(found)).toBe(true);

    // Expand brings its neighbours: what it uses, what uses it, its module.
    const before = brain().order;
    importedConnector.nodeExpand.expand({ nodeId: found, sourceId: dataset.id });
    await expect.poll(() => brain().order).toBeGreaterThan(before + 3);
    expect(brain().hasNode(importedSceneId(dataset.id, "Gen.d12344"))).toBe(true);

    // Only what was shown was made: a few dozen of 20,421 nodes, after a search, an expand and a top level.
    expect(dataset.index.compact.madeCount).toBeLessThan(200);

    // The Data table reads every row from the index, and leaves none of them made.
    const records = importedRecords(dataset);
    expect(records.nodes).toHaveLength(total);
    expect(records.soFar).toBe(false);
    expect(dataset.index.compact.madeCount).toBeLessThan(200);
  });
});

/** Where the Lean export writes: LEAN_PROOFMAP_OUT, else the main checkout's `tools/lean-proofmap/out` (gitignored). */
const proofMapOut = (): string | null => {
  if (process.env.LEAN_PROOFMAP_OUT) return process.env.LEAN_PROOFMAP_OUT;
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
    return join(dirname(resolve(common)), "tools/lean-proofmap/out");
  } catch {
    return null;
  }
};

const realFile = (name: string): string | null => {
  const out = proofMapOut();
  const path = out ? join(out, name) : null;
  return path && existsSync(path) ? path : null;
};

const fiftyK = realFile("mathlib-proofmap-50k.ndjson");
if (!fiftyK) console.log("[proofMapDrop] skipped the real-data test: no mathlib-proofmap-50k.ndjson (run tools/lean-proofmap/export.sh)");

/** The theorem the most declarations use, by its name. */
const mostUsedTheorem = (dataset: ImportedDataset): string => {
  const { compact } = dataset.index;
  let best = -1;
  let bestUses = -1;
  for (let node = 0; node < compact.nodeCount; node += 1) {
    if (compact.fieldValue(node, "kind") !== "theorem") continue;
    const uses = compact.graph.in.offsets[node + 1]! - compact.graph.in.offsets[node]!;
    if (uses > bestUses) [best, bestUses] = [node, uses];
  }
  return compact.rawId(best);
};

const timed = async <T>(what: string, run: () => Promise<T> | T): Promise<T> => {
  const started = performance.now();
  const value = await run();
  console.log(`[proofMapDrop] ${what}: ${Math.round(performance.now() - started)} ms`);
  return value;
};

describe.skipIf(!fiftyK)("the 50k Mathlib proof map, as the export writes it", () => {
  it("drops, opens on its top level, and a search and an expand answer", async () => {
    const blob = await openAsBlob(fiftyK!);
    const imported = await timed("drop and index", () => importGraphFile(dropped("mathlib-proofmap-50k.ndjson", blob)));
    const dataset = getImportedDataset(imported.sourceId)!;
    const { compact } = dataset.index;
    console.log(
      `[proofMapDrop] mathlib-proofmap-50k: ${compact.nodeCount} nodes, ${compact.graph.linkCount} links, ${brain().order} drawn on its top level`,
    );
    expect(compact.nodeCount).toBeGreaterThan(50_000);

    // The top level: Mathlib's folders, each with how much it holds; the search is open.
    expect(brain().order).toBeGreaterThan(1);
    expect(brain().order).toBeLessThanOrEqual(TOP_LEVEL_MAX_NODES);
    expect(brain().hasNode(importedSceneId(dataset.id, "folder:Mathlib"))).toBe(true);
    expect(wholeLoadsOf(dataset.id)).toHaveLength(0);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);

    // A search for the most-used theorem finds it, and brings it in.
    const name = mostUsedTheorem(dataset);
    const hits = await timed(`search for ${name}`, () => searchAndBring(dataset, name));
    expect(hits[0]!.label).toBe(name);
    const theorem = importedSceneId(dataset.id, name);
    expect(brain().hasNode(theorem)).toBe(true);

    // Expand brings what uses it (a lookup stops at 80 neighbours).
    const before = brain().order;
    await timed(`expand ${name}`, async () => {
      importedConnector.nodeExpand.expand({ nodeId: theorem, sourceId: dataset.id });
      await expect.poll(() => brain().order, { timeout: 10_000 }).toBeGreaterThan(before + 10);
    });
    const usedBy = brain()
      .inEdges(theorem)
      .filter((edge) => LEAN_USE_RELATIONS.includes(String(brain().getEdgeAttributes(edge)!.type)));
    expect(usedBy.length).toBeGreaterThan(10);

    // Of tens of thousands of nodes, only those shown were made.
    console.log(`[proofMapDrop] made ${compact.madeCount} of ${compact.nodeCount} nodes`);
    expect(compact.madeCount).toBeLessThan(1_000);
  }, 120_000);
});

// All of Mathlib (about 230 MB): opt in with LEAN_PROOFMAP_FULL=1, it takes a while.
const full = process.env.LEAN_PROOFMAP_FULL ? realFile("mathlib-proofmap.ndjson") : null;
describe.skipIf(!full)("the whole Mathlib proof map", () => {
  it("drops, opens on its top level, and a search and an expand answer", async () => {
    const blob = await openAsBlob(full!);
    const imported = await timed("drop and index all of Mathlib", () => importGraphFile(dropped("mathlib-proofmap.ndjson", blob)));
    const dataset = getImportedDataset(imported.sourceId)!;
    const { compact } = dataset.index;
    console.log(`[proofMapDrop] mathlib-proofmap: ${compact.nodeCount} nodes, ${compact.graph.linkCount} links, ${brain().order} drawn`);
    expect(compact.nodeCount).toBeGreaterThan(300_000);
    expect(brain().order).toBeLessThanOrEqual(TOP_LEVEL_MAX_NODES);
    const hits = await timed("search for Nat.succ_le", () => searchAndBring(dataset, "Nat.succ_le"));
    const found = String(hits[0]!.label);
    const before = brain().order;
    await timed(`expand ${found}`, async () => {
      importedConnector.nodeExpand.expand({ nodeId: importedSceneId(dataset.id, found), sourceId: dataset.id });
      await expect.poll(() => brain().order, { timeout: 30_000 }).toBeGreaterThan(before);
    });
    console.log(`[proofMapDrop] made ${compact.madeCount} of ${compact.nodeCount} nodes`);
    expect(compact.madeCount).toBeLessThan(2_000);
  }, 600_000);
});
