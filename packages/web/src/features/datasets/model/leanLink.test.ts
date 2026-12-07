import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, openAsBlob, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";

import { compactGraphBytes, LEAN_READY_MAPPING, LEAN_USE_RELATIONS } from "@semantra/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { importGraphFile, importGraphFromLink } from "./importGraph";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { findDatasetPath, type ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { readNodeRecord, type SizedGraphFile } from "@/entities/query/lib/importedConnector/readTasks";
import { connectorEntries } from "@/entities/query/model/connectorEntries";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { queryClient } from "@/shared/api/queryClient";

/**
 * #272: all of Mathlib opens from a link, gzip unpacked as it streams in. The data is real: the
 * gzipped copies of the export's files (`tools/lean-proofmap/out/*.ndjson.gz`), served from a local
 * HTTP server as Supabase Storage would serve them (raw gzip bytes, no Content-Encoding). Skipped
 * with a note when they are absent.
 */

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
const out = proofMapOut();
const realFile = (name: string): string | null => {
  const path = out ? join(out, name) : null;
  return path && existsSync(path) ? path : null;
};

const tenK = realFile("mathlib-proofmap-10k.ndjson");
const tenKGz = realFile("mathlib-proofmap-10k.ndjson.gz");
const fullGz = realFile("mathlib-proofmap.ndjson.gz");
if (!tenK || !tenKGz) console.log("[leanLink] skipped the 10k link test: no mathlib-proofmap-10k.ndjson(.gz) (run tools/lean-proofmap/export.sh, then gzip -k)");
if (!fullGz) console.log("[leanLink] skipped the full link test: no mathlib-proofmap.ndjson.gz (gzip -k tools/lean-proofmap/out/mathlib-proofmap.ndjson)");

/** A local server for the export's folder, counting what it is asked for. */
let server: Server;
let base = "";
const asked: string[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    asked.push(request.url ?? "");
    const path = out ? join(out, decodeURIComponent(new URL(request.url ?? "/", "http://here").pathname.slice(1))) : "";
    if (!out || !path.startsWith(out) || !existsSync(path)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/gzip", "Content-Length": statSync(path).size });
    createReadStream(path).pipe(response);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((done) => server.close(() => done())));

const brain = () => useGraphStore.getState().brain.graph;

const resetAll = () => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useCommandPaletteStore.getState().close();
  queryClient.clear();
};

/** What a person does on an opened Mathlib: search a name and bring it in, then expand it. What the Scene then holds. */
const searchAndExpand = async (dataset: ImportedDataset, name: string) => {
  const hits = await importedConnector.searchEntities({
    query: name,
    signal: new AbortController().signal,
    source: { sourceId: dataset.id, sourceName: dataset.name },
  });
  expect(hits.length).toBeGreaterThan(0);
  await runQueryCommand(hits[0]!.commands[0] as QueryCommand, { sourceId: dataset.id });
  const node = importedSceneId(dataset.id, String(hits[0]!.label));
  const before = brain().order;
  importedConnector.nodeExpand.expand({ nodeId: node, sourceId: dataset.id });
  await expect.poll(() => brain().order, { timeout: 10_000 }).toBeGreaterThan(before);
  const scene: string[] = [];
  brain().forEachNode((id: string) => scene.push(id));
  return { hits: hits.map((hit) => String(hit.label)), scene: scene.sort() };
};

/** The theorem the most declarations use. */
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

/** Pairs two use steps (`is about`, `proves with`) apart, for a path. */
const twoStepPairs = (dataset: ImportedDataset, count: number): [string, string][] => {
  const { compact } = dataset.index;
  const usedBy = (node: number): number[] => {
    const found: number[] = [];
    compact.forEachLink(node, (neighbour, link, direction, kind) => {
      if (direction === "out" && LEAN_USE_RELATIONS.includes(compact.relationOf(link, kind) ?? "")) found.push(neighbour);
    });
    return found;
  };
  const pairs: [string, string][] = [];
  for (let node = 0; node < compact.nodeCount && pairs.length < count; node += 1) {
    if (compact.fieldValue(node, "kind") !== "theorem") continue;
    const end = usedBy(node).flatMap(usedBy).find((far) => far !== node);
    if (end !== undefined) pairs.push([compact.rawId(node), compact.rawId(end)]);
  }
  return pairs;
};

describe("opening from a link waits for the person", () => {
  it("has no configured link by default, and nothing is fetched by loading the app's entries", () => {
    const lean = connectorEntries().find((entry) => entry.id === "lean")!;
    expect(lean.fromLink).toEqual({ url: "" });
    expect(asked).toEqual([]);
  });

  it("says why a link that names no proof map is not opened, without fetching it", async () => {
    await expect(importGraphFromLink(`${base}/graph.json`, { readWith: LEAN_READY_MAPPING.id })).rejects.toThrow(
      /Only a Lean proof map/,
    );
    expect(asked).toEqual([]);
  });

  it("says when the server has no such file", async () => {
    await expect(importGraphFromLink(`${base}/missing.ndjson.gz`, { readWith: LEAN_READY_MAPPING.id })).rejects.toThrow(
      /could not be fetched .* answered 404/,
    );
    asked.length = 0;
  });
});

describe.skipIf(!tenK || !tenKGz)("the 10k Mathlib proof map, gzipped, opened from a link", () => {
  let fromLink: ImportedDataset;
  let dropped: ImportedDataset;

  beforeAll(async () => {
    resetAll();
    const url = `${base}/mathlib-proofmap-10k.ndjson.gz?token=abc`;
    const started = performance.now();
    const imported = await importGraphFromLink(url, { readWith: LEAN_READY_MAPPING.id });
    console.log(`[leanLink] 10k from a link: ready in ${((performance.now() - started) / 1000).toFixed(2)} s`);
    fromLink = getImportedDataset(imported.sourceId)!;
  }, 120_000);

  it("fetched once, only when asked, read with Lean", () => {
    expect(asked).toEqual(["/mathlib-proofmap-10k.ndjson.gz?token=abc"]);
    expect(fromLink.name).toBe("mathlib-proofmap-10k");
    expect(fromLink.readWith).toEqual({ id: "lean", name: "Lean" });
  });

  it("answers a search and an expand as the same file dropped as a File does, and is the very Dataset the drop makes", async () => {
    const theorem = mostUsedTheorem(fromLink);
    const linkSeen = await searchAndExpand(fromLink, theorem);

    // The same file dropped as a File, from nothing again.
    resetAll();
    const blob = await openAsBlob(tenK!);
    const droppedImport = await importGraphFile(
      { name: "mathlib-proofmap-10k.ndjson", text: "", bytes: blob.size, blob },
      { readWith: LEAN_READY_MAPPING.id },
    );
    dropped = getImportedDataset(droppedImport.sourceId)!;
    const dropSeen = await searchAndExpand(dropped, theorem);

    expect(fromLink).not.toBe(dropped);
    // Its id is its content's: the link and the drop land on the same Dataset.
    expect(fromLink.id).toBe(dropped.id);
    expect(fromLink.files[0]!.bytes).toBe(dropped.files[0]!.bytes);
    expect(fromLink.index.compact.nodeCount).toBe(dropped.index.compact.nodeCount);
    expect(fromLink.index.compact.graph.linkCount).toBe(dropped.index.compact.graph.linkCount);
    expect(fromLink.index.compact.graph).toEqual(dropped.index.compact.graph);
    console.log(
      `[leanLink] 10k: ${fromLink.index.compact.nodeCount} nodes, ${fromLink.index.compact.graph.linkCount} links, both ways; ` +
        `search "${theorem}" then expand: ${linkSeen.scene.length} in the Scene, both ways`,
    );

    expect(linkSeen.hits).toEqual(dropSeen.hits);
    expect(linkSeen.hits[0]).toBe(theorem);
    expect(linkSeen.scene).toEqual(dropSeen.scene);
    expect(linkSeen.scene.length).toBeGreaterThan(10);
  }, 60_000);

  it("finds the same paths as the dropped file", () => {
    const pairs = twoStepPairs(fromLink, 20);
    expect(pairs.length).toBe(20);
    let found = 0;
    for (const [from, to] of pairs) {
      const viaLink = findDatasetPath(fromLink, [importedSceneId(fromLink.id, from)], [importedSceneId(fromLink.id, to)], fromLink.pathOptions);
      const viaDrop = findDatasetPath(dropped, [importedSceneId(dropped.id, from)], [importedSceneId(dropped.id, to)], dropped.pathOptions);
      expect(viaLink).toEqual(viaDrop);
      if (viaLink.outcome === "found") found += 1;
    }
    console.log(`[leanLink] 10k: ${found} of ${pairs.length} paths found, the same both ways`);
    expect(found).toBeGreaterThan(0);
  });

  it("reads a declaration's doc string back from the unpacked bytes it kept", async () => {
    const { compact } = fromLink.index;
    const linkBlob = (fromLink.files[0] as SizedGraphFile).blob!;
    const dropBlob = (dropped.files[0] as SizedGraphFile).blob!;
    expect(linkBlob.size).toBe(dropBlob.size);
    let withDoc = 0;
    for (let node = 0; node < compact.nodeCount && withDoc < 50; node += 1) {
      const record = await readNodeRecord(linkBlob, compact.graph, node);
      if (!record?.doc) continue;
      expect(record).toEqual(await readNodeRecord(dropBlob, dropped.index.compact.graph, node));
      withDoc += 1;
    }
    expect(withDoc).toBe(50);
  });
});

describe.skipIf(!fullGz)("all of Mathlib, gzipped, opened from a link", () => {
  it("is ready, opened on its top level, and says how long it took and how big its index is", async () => {
    resetAll();
    const started = performance.now();
    const imported = await importGraphFromLink(`${base}/mathlib-proofmap.ndjson.gz`, { readWith: LEAN_READY_MAPPING.id });
    const seconds = (performance.now() - started) / 1000;
    const dataset = getImportedDataset(imported.sourceId)!;
    const { compact } = dataset.index;
    const indexBytes = compactGraphBytes(compact.graph);
    const unpacked = (dataset.files[0] as SizedGraphFile).blob!.size;
    console.log(
      `[leanLink] all of Mathlib from a link (${(statSync(fullGz!).size / 1e6).toFixed(1)} MB gzipped): ready in ${seconds.toFixed(1)} s; ` +
        `${compact.nodeCount} nodes, ${compact.graph.linkCount} links; index ${(indexBytes / 1e6).toFixed(1)} MB; unpacked bytes kept ${(unpacked / 1e6).toFixed(1)} MB; ${brain().order} drawn`,
    );
    expect(compact.nodeCount).toBeGreaterThan(300_000);
    expect(brain().order).toBeGreaterThan(1);
    const { hits } = await searchAndExpand(dataset, "Nat.succ_le");
    expect(hits.length).toBeGreaterThan(0);
    console.log(`[leanLink] made ${compact.madeCount} of ${compact.nodeCount} nodes`);
  }, 600_000);
});
