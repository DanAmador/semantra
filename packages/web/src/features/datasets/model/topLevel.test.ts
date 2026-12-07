import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { importGraphFile } from "./importGraph";
import { GRAPHIFY_SAMPLE } from "./sampleGraphs";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { MEMBER_COUNT_PROPERTY } from "@/entities/query/lib/importedConnector/datasetGraph";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId, type ImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { hydrateWorkspace, serializeWorkspace } from "@/entities/workspace/workspaceDoc";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { showRowInScene } from "@/features/datasets/records/showInScene";
import { runSceneRestore } from "@/features/scene/query-explorer/restoreScene";
import { queryClient } from "@/shared/api/queryClient";

/**
 * #263: a big dropped file opens on the top of its hierarchy with a search; a small one, the bundled
 * Graphify sample among them, draws whole as before.
 */

const brain = () => useGraphStore.getState().brain.graph;

const TOP_FOLDERS = 12;
const SUBFOLDERS = 10;
const TOTAL_NODES = 20_000;

/**
 * A 20,000-node graph file with folders: 12 top folders of 10 subfolders each, the rest files spread
 * over the subfolders, `contains` from each folder to what it holds, and a few `imports` between files.
 */
const generatedLibrary = (): string => {
  const nodes: { id: string; label: string; type: string }[] = [];
  const links: { source: string; target: string; relation: string }[] = [];
  const subfolders: string[] = [];
  for (let top = 0; top < TOP_FOLDERS; top += 1) {
    nodes.push({ id: `f${top}`, label: `Folder ${top}`, type: "Folder" });
    for (let sub = 0; sub < SUBFOLDERS; sub += 1) {
      const id = `f${top}/s${sub}`;
      nodes.push({ id, label: `Folder ${top}.${sub}`, type: "Folder" });
      links.push({ source: `f${top}`, target: id, relation: "contains" });
      subfolders.push(id);
    }
  }
  for (let file = 0; nodes.length < TOTAL_NODES; file += 1) {
    const id = `file${file}`;
    nodes.push({ id, label: `File ${file}`, type: "File" });
    links.push({ source: subfolders[file % subfolders.length]!, target: id, relation: "contains" });
    if (file > 0) links.push({ source: id, target: `file${file - 1}`, relation: "imports" });
    if (file > 7) links.push({ source: id, target: `file${file - 7}`, relation: "imports" });
  }
  return JSON.stringify({ directed: true, nodes, links });
};

const dropLibrary = async () => {
  const imported = await importGraphFile({ name: "library.json", text: generatedLibrary() });
  return imported.sourceId as ImportedDatasetId;
};

const remoteQueriesOf = (sourceId: string): NamedQuery[] =>
  useNamedQueryStore
    .getState()
    .queries.filter((query) => query.producer.kind === "remote" && query.producer.plan.sourceId === sourceId);

const wholeLoadsOf = (sourceId: string): NamedQuery[] =>
  remoteQueriesOf(sourceId).filter(
    (query) =>
      query.producer.kind === "remote" &&
      query.producer.plan.operation.kind === "load" &&
      query.producer.plan.operation.within === undefined,
  );

const nodeIdsNow = (): string[] => {
  const ids: string[] = [];
  brain().forEachNode((id) => ids.push(id));
  return ids.sort();
};

const labelsNow = (): string[] => nodeIdsNow().map((id) => String((brain().getNodeAttributes(id) as BrainNodeAttributes).label));

/** What top folder `top` of the generated library holds: its subfolders and the files dealt to them. */
const heldBy = (top: number): number => {
  const files = TOTAL_NODES - TOP_FOLDERS * (SUBFOLDERS + 1);
  const subfolderCount = TOP_FOLDERS * SUBFOLDERS;
  let held = SUBFOLDERS;
  for (let sub = top * SUBFOLDERS; sub < (top + 1) * SUBFOLDERS; sub += 1) {
    held += Math.floor(files / subfolderCount) + (sub < files % subfolderCount ? 1 : 0);
  }
  return held;
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useCommandPaletteStore.getState().close();
  queryClient.clear();
});

describe("a big dropped file opens on its top level (#263)", () => {
  it("draws only the 12 top folders of a 20,000-node file, each with how many nodes it holds, and opens the search", async () => {
    const datasetId = await dropLibrary();

    expect(brain().order).toBe(TOP_FOLDERS);
    for (let top = 0; top < TOP_FOLDERS; top += 1) {
      const attrs = brain().getNodeAttributes(importedSceneId(datasetId, `f${top}`)) as BrainNodeAttributes;
      expect(attrs.label).toBe(`Folder ${top}`);
      // Every folder holds its 10 subfolders and an even share of the files.
      expect(attrs.properties?.[MEMBER_COUNT_PROPERTY]).toBe(heldBy(top));
    }
    // Nothing was drawn whole: one `load within` the top folders, named for what it is.
    expect(wholeLoadsOf(datasetId)).toHaveLength(0);
    const [top] = remoteQueriesOf(datasetId);
    expect(top?.label).toBe("Top of library");
    expect(top?.producer.kind === "remote" && top.producer.plan.operation).toEqual({
      kind: "load",
      within: { roots: Array.from({ length: TOP_FOLDERS }, (_, index) => `f${index}`), depth: 0 },
    });
    // The search box is open: the rest is found from there.
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    // Search still reaches what is not drawn.
    expect(useImportedDatasetStore.getState().datasets.get(datasetId)?.index.nodes.size).toBe(TOTAL_NODES);
  });

  it("Expand on a top folder brings all it holds one level down: its 10 subfolders", async () => {
    const datasetId = await dropLibrary();
    const folderId = importedSceneId(datasetId, "f3");
    const folder = () => ({ ...brain().getNodeAttributes(folderId), id: folderId }) as BrainNodeAttributes;
    expect(importedConnector.nodeExpand.isExpanded(folder())).toBe(false);

    importedConnector.nodeExpand.expand({ nodeId: folderId, sourceId: datasetId });
    await expect.poll(() => brain().order).toBe(TOP_FOLDERS + SUBFOLDERS);

    for (let sub = 0; sub < SUBFOLDERS; sub += 1) {
      expect(brain().hasNode(importedSceneId(datasetId, `f3/s${sub}`))).toBe(true);
    }
    // With the folder's `contains` link to each.
    expect(brain().size).toBe(SUBFOLDERS);
    expect(importedConnector.nodeExpand.isExpanded(folder())).toBe(true);
    expect(wholeLoadsOf(datasetId)).toHaveLength(0);
  });

  it("Expand on a folder of more files than a lookup brings (80) brings every one of them", async () => {
    const datasetId = await dropLibrary();
    importedConnector.nodeExpand.expand({ nodeId: importedSceneId(datasetId, "f3"), sourceId: datasetId });
    await expect.poll(() => brain().order).toBe(TOP_FOLDERS + SUBFOLDERS);
    const subfolderId = importedSceneId(datasetId, "f3/s0");
    const held = useImportedDatasetStore.getState().datasets.get(datasetId)!.index.adjacency.get(subfolderId)!.filter(
      (entry) => entry.relation === "contains" && entry.direction === "out",
    ).length;
    expect(held).toBeGreaterThan(80);

    importedConnector.nodeExpand.expand({ nodeId: subfolderId, sourceId: datasetId });
    await expect.poll(() => brain().order).toBe(TOP_FOLDERS + SUBFOLDERS + held);
    const opening = remoteQueriesOf(datasetId).at(-1);
    expect(opening?.producer.kind === "remote" && opening.producer.plan.operation).toEqual({
      kind: "load",
      within: { roots: ["f3/s0"], depth: 1 },
    });
  });

  it("Show in the Scene on a node that is not drawn brings it in, and only it", async () => {
    const datasetId = await dropLibrary();
    const fileId = importedSceneId(datasetId, "file1234");
    expect(brain().hasNode(fileId)).toBe(false);

    const outcome = await showRowInScene({ id: fileId, name: "File 1234", fields: {} }, datasetId);

    expect(outcome).toEqual({ shown: true });
    expect(brain().hasNode(fileId)).toBe(true);
    expect(brain().order).toBe(TOP_FOLDERS + 1);
  });

  it("a saved Workspace restores the same top level and expansion, not the whole file", async () => {
    const datasetId = await dropLibrary();
    const folderId = importedSceneId(datasetId, "f3");
    importedConnector.nodeExpand.expand({ nodeId: folderId, sourceId: datasetId });
    await expect.poll(() => brain().order).toBe(TOP_FOLDERS + SUBFOLDERS);
    const before = nodeIdsNow();
    const doc = serializeWorkspace();

    // A fresh Scene with the file still in the session (its files come back with the Workspace).
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    queryClient.clear();
    await hydrateWorkspace(doc);
    await runSceneRestore();

    expect(nodeIdsNow()).toEqual(before);
    expect(wholeLoadsOf(datasetId)).toHaveLength(0);
  });

  it("a restore with nothing saved for a big file draws nothing of it, rather than the whole file", async () => {
    const datasetId = await dropLibrary();
    for (const query of remoteQueriesOf(datasetId)) useNamedQueryStore.getState().removeByHandle(query.handle);
    useGraphStore.getState().resetScene();

    await runSceneRestore({ force: true });

    expect(brain().order).toBe(0);
    expect(useSceneDataSourceStore.getState().attachedSources.has(datasetId)).toBe(true);
  });

  it("a big file with no hierarchy opens empty, with its search", async () => {
    const nodes = Array.from({ length: 6_000 }, (_, index) => ({ id: `n${index}`, label: `Node ${index}` }));
    // Each node cites the two before it: no tree, so no hierarchy.
    const links = nodes.slice(2).flatMap((node, index) => [
      { source: node.id, target: `n${index}`, relation: "cites" },
      { source: node.id, target: `n${index + 1}`, relation: "cites" },
    ]);
    const imported = await importGraphFile({ name: "flat.json", text: JSON.stringify({ directed: true, nodes, links }) });

    expect(brain().order).toBe(0);
    expect(remoteQueriesOf(imported.sourceId)).toHaveLength(0);
    expect(useSceneDataSourceStore.getState().attachedSources.has(imported.sourceId)).toBe(true);
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });
});

describe("a small file still draws whole (#263)", () => {
  it("draws the bundled Graphify sample whole, as today: all 393 nodes and 515 links through one load", async () => {
    const text = readFileSync(new URL("../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url), "utf8");
    const imported = await importGraphFile({ name: GRAPHIFY_SAMPLE.fileName, text, datasetName: GRAPHIFY_SAMPLE.name });

    expect(brain().order).toBe(393);
    expect(brain().size).toBe(515);
    expect(wholeLoadsOf(imported.sourceId)).toHaveLength(1);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });
});

/** Python 3 on this machine, for the test that runs the Lean export's own converter; null without it. */
const python = ((): string | null => {
  try {
    execFileSync("python3", ["--version"], { stdio: "ignore" });
    return "python3";
  } catch {
    return null;
  }
})();

/** The Lean export's converter: in the private repo, not in every checkout. */
const converter = new URL("../../../../../../tools/lean-proofmap/scripts/to_nodelink.py", import.meta.url).pathname;

describe.skipIf(!python || !existsSync(converter))("a Lean proof map as the Lean export's converter writes it (#263)", () => {
  it("opens on Mathlib's top folders, under the one Mathlib folder, with their counts", async () => {
    // A proof map in the export's NDJSON shape (tools/lean-proofmap/README.md): a folder tree under
    // `Mathlib`, modules in its leaf folders, declarations in modules using each other.
    const tops = ["Algebra", "Analysis", "Topology", "Order"];
    const records: object[] = [{ t: "meta", cut: "test" }];
    records.push({ t: "topic", id: "folder:Mathlib", label: "Mathlib", parent: null, source: "folders" });
    let decl = 0;
    for (const top of tops) {
      records.push({ t: "topic", id: `folder:Mathlib.${top}`, label: top, parent: "folder:Mathlib", source: "folders" });
      for (let mod = 0; mod < 15; mod += 1) {
        const name = `Mathlib.${top}.M${mod}`;
        records.push({ t: "module", name, folder: `folder:Mathlib.${top}`, imports: [] });
        for (let index = 0; index < 100; index += 1) {
          records.push({ t: "decl", id: decl, name: `${top}.m${mod}.thm${index}`, kind: "theorem", module: name });
          decl += 1;
        }
      }
    }
    for (let id = 2; id < decl; id += 1) records.push({ t: "uses", id, stmt: [id - 1], proof: [id - 2] });
    const dir = mkdtempSync(join(tmpdir(), "lean-proofmap-"));
    const ndjson = join(dir, "proofmap.ndjson");
    const out = join(dir, "mathlib.json");
    writeFileSync(ndjson, records.map((record) => JSON.stringify(record)).join("\n"));
    execFileSync(python!, [converter, ndjson, out], { stdio: "ignore" });

    const imported = await importGraphFile({ name: "mathlib.json", text: readFileSync(out, "utf8") });
    const datasetId = imported.sourceId as ImportedDatasetId;

    // 6,000 declarations, 60 modules, 5 topics: past 5,000, so only the top is drawn.
    expect(useImportedDatasetStore.getState().datasets.get(datasetId)?.index.nodes.size).toBe(6_065);
    expect(labelsNow().sort()).toEqual(["Algebra", "Analysis", "Mathlib", "Order", "Topology"]);
    const algebra = brain().getNodeAttributes(importedSceneId(datasetId, "tfolder:Mathlib.Algebra")) as BrainNodeAttributes;
    // 15 modules of 100 declarations each.
    expect(algebra.properties?.[MEMBER_COUNT_PROPERTY]).toBe(1_515);
    expect(wholeLoadsOf(datasetId)).toHaveLength(0);
  });
});
