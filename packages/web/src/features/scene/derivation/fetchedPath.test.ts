// A fetched path through the derivation (#266), on real data: the bundled Graphify sample, dropped by
// the same import a drop runs, its route fetched by the file connector's own path operation.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { evaluateTraversal } from "./evaluateTraversal";
import { fetchedPathQuery } from "./fetchedPath";
import { selectPathFocus } from "./pathFocus";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { importedConnector } from "@/entities/query/lib/importedConnector";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { pathEndingText } from "@/entities/query/lib/pathEnding";
import { wikidataConnector } from "@/entities/query/lib/wikidataConnector";

vi.mock("@/entities/query/lib/wikidataPathfinder", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/entities/query/lib/wikidataPathfinder")>()),
  findWikidataPath: vi.fn(),
}));
import { findWikidataPath } from "@/entities/query/lib/wikidataPathfinder";

const SAMPLE_NAME = "obsidian-library-linker.graph.json";
const SAMPLE_TEXT = readFileSync(new URL(`../../../../public/samples/${SAMPLE_NAME}`, import.meta.url), "utf8");

const drop = () => {
  const { sourceId } = importedConnector.fileImport.importFile({ name: SAMPLE_NAME, text: SAMPLE_TEXT });
  const dataset = [...useImportedDatasetStore.getState().datasets.values()].find((d) => d.id === sourceId)!;
  return { sourceId, dataset };
};

/** The two ends of a route at least `min` links long, found by a plain BFS over the drop's links. */
const farPair = (links: readonly { source: unknown; target: unknown }[], min: number): [string, string] => {
  const next = new Map<string, string[]>();
  for (const l of links) {
    const a = String(l.source);
    const b = String(l.target);
    next.set(a, [...(next.get(a) ?? []), b]);
    next.set(b, [...(next.get(b) ?? []), a]);
  }
  for (const start of next.keys()) {
    const dist = new Map([[start, 0]]);
    const queue = [start];
    for (let h = 0; h < queue.length; h += 1) {
      for (const n of next.get(queue[h]!) ?? []) {
        if (dist.has(n)) continue;
        dist.set(n, dist.get(queue[h]!)! + 1);
        queue.push(n);
      }
    }
    const far = [...dist].find(([, d]) => d >= min);
    if (far) return [start, far[0]];
  }
  throw new Error("the sample has no route that long");
};

beforeEach(() => {
  useImportedDatasetStore.getState().clear();
  vi.mocked(findWikidataPath).mockReset();
});

describe("a fetched path through the derivation", () => {
  it("marks the fetched route's links as the path, rings its stops, and turns the focus on", async () => {
    const { sourceId, dataset } = drop();
    const [start, far] = farPair(dataset.payload.links, 3);
    const result = await importedConnector.executeRemoteQuery({
      kind: "remote",
      connectorId: importedConnector.id,
      sourceId,
      sourceName: dataset.name,
      operation: { kind: "path", sources: [{ id: start, label: "a" }], targets: [{ id: far, label: "b" }] },
    });

    // The fetch brings the route into the Scene.
    const brain = createGraphologyBrain();
    for (const node of result.payload.nodes) {
      brain.mutate.addNode(String(node.id), { id: String(node.id), label: String(node.label ?? node.id), type: "Part", active: true });
    }
    for (const link of result.payload.links) {
      brain.mutate.addEdge(String(link.id), String(link.source), String(link.target), {
        id: String(link.id), source: String(link.source), target: String(link.target), type: "contact", active: true,
      });
    }
    const ids = result.payload.nodes.map((n) => String(n.id));
    const query = fetchedPathQuery({ nodeIds: ids }, { id: "path:fetched", label: "Path: fetched" })!;

    const derived = evaluateTraversal(brain, [query]);
    expect([...derived.pathEdgeKeys].sort()).toEqual(result.payload.links.map((l) => String(l.id)).sort());
    expect([...derived.pathStopNodeIds].sort()).toEqual([...ids].sort());
    expect(selectPathFocus([query])).toBe(true);
  });

  it("keeps the fetched route when the whole sample is in the Scene, ties included", async () => {
    const { sourceId, dataset } = drop();
    const brain = createGraphologyBrain();
    for (const node of dataset.payload.nodes) {
      brain.mutate.addNode(String(node.id), { id: String(node.id), label: String(node.label ?? node.id), type: "Part", active: true });
    }
    for (const link of dataset.payload.links) {
      if (brain.graph.hasEdge(String(link.id))) continue;
      brain.mutate.addEdge(String(link.id), String(link.source), String(link.target), {
        id: String(link.id), source: String(link.source), target: String(link.target), type: "contact", active: true,
      });
    }
    const starts = dataset.payload.nodes.map((n) => String(n.id)).filter((_, i) => i % 7 === 0).slice(0, 12);
    let checked = 0;
    for (const start of starts) {
      for (const far of dataset.payload.nodes.map((n) => String(n.id)).filter((_, i) => i % 11 === 0)) {
        if (far === start) continue;
        const result = await importedConnector
          .executeRemoteQuery({
            kind: "remote", connectorId: importedConnector.id, sourceId, sourceName: dataset.name,
            operation: { kind: "path", sources: [{ id: start, label: "a" }], targets: [{ id: far, label: "b" }] },
          })
          .catch(() => null);
        if (!result || result.payload.nodes.length < 3) continue;
        const ids = result.payload.nodes.map((n) => String(n.id));
        const query = fetchedPathQuery({ nodeIds: ids }, { id: "path:f", label: "f" })!;
        const derived = evaluateTraversal(brain, [query]);
        expect([...derived.highlightedNodeIds].sort(), `${start} -> ${far}`).toEqual([...ids].sort());
        expect(derived.pathEdgeKeys.size).toBe(ids.length - 1);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(30);
  });

  it("gives no route no query to draw", () => {
    expect(fetchedPathQuery({ nodeIds: [] }, { id: "p", label: "p" })).toBeNull();
  });
});

describe("the ending when there is no path", () => {
  it("reads the same for Wikidata and for a dropped file", async () => {
    vi.mocked(findWikidataPath).mockResolvedValue({ outcome: "notFound" });
    const wikidata = await wikidataConnector
      .executeRemoteQuery({
        kind: "remote",
        connectorId: wikidataConnector.id,
        sourceId: "wikidata",
        sourceName: "Wikidata",
        operation: { kind: "path", sources: [{ id: "Q1", label: "Q1" }], targets: [{ id: "Q2", label: "Q2" }] },
      })
      .then(() => "no error", (error: Error) => error.message);

    const { sourceId, dataset } = drop();
    const linked = new Set(dataset.payload.links.flatMap((l) => [String(l.source), String(l.target)]));
    const lone = dataset.payload.nodes.find((n) => !linked.has(String(n.id)));
    const startId = String(dataset.payload.links[0]!.source);
    expect(lone, "the sample has an unlinked node").toBeDefined();
    const file = await importedConnector
      .executeRemoteQuery({
        kind: "remote",
        connectorId: importedConnector.id,
        sourceId,
        sourceName: dataset.name,
        operation: { kind: "path", sources: [{ id: startId, label: "s" }], targets: [{ id: String(lone!.id), label: "t" }] },
      })
      .then(() => "no error", (error: Error) => error.message);

    expect(wikidata).toBe(pathEndingText("none", "Q1 and Q2"));
    expect(file).toMatch(/^No path found between .+ and .+\.$/);
    const template = (text: string) => text.replace(/between .+\.$/, "between X.");
    expect(template(file)).toBe(template(wikidata));
  });

  it("words the limit ending once", () => {
    expect(pathEndingText("limit", "A and B")).toContain("within the search limit");
  });
});
