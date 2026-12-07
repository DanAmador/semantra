import { execFileSync } from "node:child_process";
import { existsSync, openAsBlob } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { LEAN_PATH_DEFAULTS, LEAN_READY_MAPPING, LEAN_USE_RELATIONS, mostUsedDeclarations } from "@semantra/core";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { importGraphFile } from "./importGraph";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { findDatasetPath, topLevelOf, type ImportedDataset } from "@/entities/query/lib/importedConnector/datasetGraph";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { importedSceneId } from "@/entities/query/lib/importedConnector/identity";
import { leanDocsAction, openLinkAction } from "@/entities/query/lib/importedConnector/nodeActions";
import { connectorEntries } from "@/entities/query/model/connectorEntries";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { queryClient } from "@/shared/api/queryClient";

/**
 * #269: the Lean Connector reads the proof map the export writes (`tools/lean-proofmap`). The data is
 * the real 10k cut, as the export wrote it, dropped on the Lean entry as the Connector library drops
 * it (`readWith: "lean"`); skipped with a note when the export has not been run here.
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

const tenK = ((): string | null => {
  const out = proofMapOut();
  const path = out ? join(out, "mathlib-proofmap-10k.ndjson") : null;
  return path && existsSync(path) ? path : null;
})();
if (!tenK) console.log("[leanConnector] skipped the real-data tests: no mathlib-proofmap-10k.ndjson (run tools/lean-proofmap/export.sh)");

const brain = () => useGraphStore.getState().brain.graph;

describe("the Lean entry", () => {
  it("reads with the Lean Ready mapping, drops a file and opens on its top level, whatever its size", () => {
    const lean = connectorEntries().find((entry) => entry.id === "lean")!;
    expect(lean.name).toBe("Lean");
    expect(lean.working).toMatchObject({ by: "reading", connectorId: "imported", readyMapping: LEAN_READY_MAPPING, sceneEntry: "topLevel" });
    expect(lean.takes.kind).toBe("files");
  });
});

describe.skipIf(!tenK)("the 10k Mathlib proof map, dropped on the Lean entry", () => {
  let dataset: ImportedDataset;

  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.getState().resetScene();
    useCommandPaletteStore.getState().close();
    queryClient.clear();
  });

  beforeAll(async () => {
    useImportedDatasetStore.getState().clear();
    const blob = await openAsBlob(tenK!);
    const imported = await importGraphFile(
      { name: "mathlib-proofmap-10k.ndjson", text: "", bytes: blob.size, blob },
      { readWith: LEAN_READY_MAPPING.id },
    );
    dataset = getImportedDataset(imported.sourceId)!;
  }, 120_000);

  const kindCount = (kind: string) => dataset.blueprint.kinds.find((entry) => entry.name === kind)?.count ?? 0;
  const raw = (id: string) => dataset.index.compact.indexOfRaw(id);
  const scene = (id: string) => importedSceneId(dataset.id, id);
  const nodeOf = (id: string) => dataset.index.nodes.get(importedSceneId(dataset.id, id))!;

  it("finds topics, declarations and use links, and records that Lean read it", () => {
    expect(dataset.readWith).toEqual({ id: "lean", name: "Lean" });
    console.log(
      `[leanConnector] 10k: ${dataset.index.compact.nodeCount} nodes, ${dataset.index.compact.graph.linkCount} links; topics ${kindCount("topic")}, theorems ${kindCount("theorem")}`,
    );
    expect(kindCount("topic")).toBeGreaterThan(300);
    expect(kindCount("theorem")).toBeGreaterThan(1_000);
    expect(kindCount("module")).toBeGreaterThan(10);
    // #281: a use reads is about (the statement names it) or proves with (only the proof does), never uses:.
    expect(new Set(dataset.blueprint.relations.map((relation) => relation.name))).toEqual(new Set(["in", "topic", "imports", "is about", "proves with"]));
    const uses = dataset.blueprint.relations.filter((relation) => LEAN_USE_RELATIONS.includes(relation.name));
    expect(uses.map((relation) => [relation.name, relation.character])).toEqual(
      expect.arrayContaining([["is about", "dependency"], ["proves with", "dependency"]]),
    );
    expect(uses.reduce((sum, relation) => sum + (relation.count ?? 0), 0)).toBeGreaterThan(10_000);
  });

  it("opens on the topic tree, and a topic's declarations hang under it", () => {
    const top = topLevelOf(dataset)!;
    expect(top.roots).toContain("overview:General algebra");
    expect(top.roots).toContain("folder:Mathlib");
    // `Nat` is named under "Numbers" in General algebra: it is a child of that topic.
    const topic = "overview:General algebra/Numbers";
    const children = new Set<string>();
    dataset.index.compact.forEachLink(raw(topic), (neighbour, link, direction, kind) => {
      if (direction === "in" && dataset.index.compact.relationOf(link, kind) === "topic") children.add(dataset.index.compact.rawId(neighbour));
    });
    expect(children.has("Nat")).toBe(true);
  });

  it("carries the Wikidata id of a famous theorem as a property, and the docs page of every declaration", () => {
    expect(nodeOf("Function.cantor_surjective").properties?.wikidata).toBe("Q474881");
    expect(nodeOf("Function.cantor_surjective").properties?.docsUrl).toMatch(
      /^https:\/\/leanprover-community\.github\.io\/mathlib4_docs\/Mathlib\/.+\.html#Function\.cantor_surjective$/,
    );
    // A declaration the list does not name has no id; a topic and a module have no page.
    expect(nodeOf("Nat.bit_val").properties?.wikidata).toBeUndefined();
    expect(nodeOf("folder:Mathlib").properties?.docsUrl).toBeUndefined();
  });

  it("agrees with the page the export wrote for each declaration", async () => {
    const blob = await openAsBlob(tenK!);
    const text = await blob.text();
    let checked = 0;
    for (const line of text.split("\n")) {
      if (!line.startsWith('{"doc"') && !line.includes('"t":"decl"')) continue;
      const record = JSON.parse(line) as { t: string; name: string; url?: string };
      if (record.t !== "decl" || !record.url) continue;
      expect(nodeOf(record.name).properties?.docsUrl).toBe(record.url);
      if (++checked >= 400) break;
    }
    expect(checked).toBe(400);
  });

  it("opens a declaration's docs page from one action, and only there", () => {
    const theorem = nodeOf("Function.cantor_surjective");
    const attributes = theorem as unknown as Parameters<NonNullable<typeof leanDocsAction.appliesTo>>[0];
    expect(leanDocsAction.appliesTo?.(attributes)).toBe(true);
    expect(leanDocsAction.href?.(attributes)).toBe(theorem.properties?.docsUrl);
    expect(openLinkAction.appliesTo?.(attributes)).toBe(false);
    expect(importedConnector.nodeContextActions.map((action) => action.id)).toContain("lean:open-docs");
    const topic = nodeOf("overview:General algebra") as unknown as typeof attributes;
    expect(leanDocsAction.appliesTo?.(topic)).toBe(false);
  });

  it("finds a path between two declarations along proof uses that avoids the 100 most-used", () => {
    const { compact } = dataset.index;
    const hubs = new Set(mostUsedDeclarations(compact.graph, LEAN_PATH_DEFAULTS.skipMostUsed).map((node) => compact.rawId(node)));
    expect(hubs.size).toBe(100);

    const usedBy = (id: string): string[] => {
      const out: string[] = [];
      compact.forEachLink(raw(id), (neighbour, link, direction, kind) => {
        if (direction === "out" && LEAN_USE_RELATIONS.includes(compact.relationOf(link, kind) ?? "")) out.push(compact.rawId(neighbour));
      });
      return out;
    };
    // Pairs a path with no defaults joins through one of the 100 (`from` uses a hub that uses `to`), and
    // that `from` also reaches `to` the long way round, by declarations that are not among them.
    const pairs: [string, string][] = [];
    for (let node = 0; node < compact.nodeCount && pairs.length < 200; node += 1) {
      if (compact.fieldValue(node, "kind") !== "theorem") continue;
      const from = compact.rawId(node);
      for (const mid of usedBy(from).filter((id) => hubs.has(id))) {
        for (const end of usedBy(mid)) if (!hubs.has(end) && !usedBy(from).includes(end)) pairs.push([from, end]);
      }
    }
    expect(pairs.length).toBeGreaterThan(0);

    // #281: the same 203 pairs, the same 90 paths, as read with the old `uses:` names before the rename.
    expect(pairs.length).toBe(203);
    const pathOf = (from: string, to: string) => {
      const result = findDatasetPath(dataset, [scene(from)], [scene(to)], dataset.pathOptions);
      return result.outcome === "found" ? result.path.nodes.map((id) => String(dataset.index.nodes.get(id)!.properties?.externalId)) : null;
    };
    expect(pathOf("succ_nsmul'", "AddZeroClass.toAdd")).toEqual(["succ_nsmul'", "add_zero", "AddZeroClass.add_zero", "AddZeroClass.toAdd"]);
    expect(pathOf("three'_nsmul", "AddZeroClass.toZero")).toEqual(["three'_nsmul", "two_nsmul", "one_nsmul", "zero_add", "AddZeroClass.zero_add", "AddZeroClass.toZero"]);
    expect(pathOf("left_neg_eq_right_neg", "AddZeroClass.toAdd")).toEqual(["left_neg_eq_right_neg", "zero_add", "AddZeroClass.zero_add", "AddZeroClass.toAdd"]);

    let around = 0;
    for (const [from, to] of pairs) {
      const result = findDatasetPath(dataset, [scene(from)], [scene(to)], dataset.pathOptions);
      if (result.outcome !== "found") continue;
      const stops = result.path.nodes.slice(1, -1).map((id) => String(dataset.index.nodes.get(id)!.properties?.externalId));
      expect(stops.some((stop) => hubs.has(stop))).toBe(false);
      // One direction, uses only: every step is an is about or proves with link, from the user to the used.
      for (const step of result.path.steps) {
        expect(LEAN_USE_RELATIONS).toContain(step.relation);
        expect(step.direction).toBe("out");
      }
      around += 1;
    }
    // The same pairs with no defaults, a path may run through a hub: the defaults are what keep it out.
    const throughHub = pairs.filter(([from, to]) => {
      const free = findDatasetPath(dataset, [scene(from)], [scene(to)], { hubs: () => false, direction: "forward", avoidRelations: ["in", "imports", "topic"] });
      return free.outcome === "found" && free.path.nodes.slice(1, -1).some((id) => hubs.has(String(dataset.index.nodes.get(id)!.properties?.externalId)));
    });
    console.log(`[leanConnector] ${pairs.length} pairs; ${around} found a path around the 100 most-used; ${throughHub.length} go through one when nothing is skipped`);
    expect(throughHub.length).toBeGreaterThan(0);
    expect(around).toBe(90);
  });
});
