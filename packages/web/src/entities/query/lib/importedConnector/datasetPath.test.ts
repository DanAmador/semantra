// A file path on the shared path engine (#261), on real data: the bundled Graphify sample, read by
// the same import a drop runs (`importedConnector.fileImport.importFile`), not a hand-written graph.
import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { importedConnector } from "../importedConnector";

import { DATASET_PATH_LIMITS, findDatasetPath, shortestPath, type ImportedDataset } from "./datasetGraph";
import { useImportedDatasetStore } from "./datasetStore";

const SAMPLE_NAME = "obsidian-library-linker.graph.json";
const SAMPLE_TEXT = readFileSync(new URL(`../../../../../public/samples/${SAMPLE_NAME}`, import.meta.url), "utf8");

const drop = (): { sourceId: string; dataset: ImportedDataset } => {
  const { sourceId } = importedConnector.fileImport.importFile({ name: SAMPLE_NAME, text: SAMPLE_TEXT });
  const dataset = [...useImportedDatasetStore.getState().datasets.values()].find((d) => d.id === sourceId);
  if (!dataset) throw new Error("the drop registered no Dataset");
  return { sourceId, dataset };
};

/** Hop distances from `start` by a plain BFS over the drop's own payload links (the oracle). */
const distancesFrom = (dataset: ImportedDataset, start: string): Map<string, number> => {
  const neighbours = new Map<string, string[]>();
  for (const link of dataset.payload.links) {
    const a = String(link.source);
    const b = String(link.target);
    neighbours.set(a, [...(neighbours.get(a) ?? []), b]);
    neighbours.set(b, [...(neighbours.get(b) ?? []), a]);
  }
  const distance = new Map([[start, 0]]);
  const queue = [start];
  for (let head = 0; head < queue.length; head += 1) {
    const id = queue[head]!;
    for (const next of neighbours.get(id) ?? []) {
      if (distance.has(next)) continue;
      distance.set(next, distance.get(id)! + 1);
      queue.push(next);
    }
  }
  return distance;
};

beforeEach(() => {
  useImportedDatasetStore.getState().clear();
});

describe("a file path on the dropped Graphify sample", () => {
  it("finds a shortest route to the farthest node, as the oracle measures it, with the drop's own links", async () => {
    const { sourceId, dataset } = drop();
    const [start] = [...dataset.index.adjacency].reduce((best, entry) =>
      entry[1].length > best[1].length ? entry : best,
    );
    const distance = distancesFrom(dataset, start);
    const [far, hops] = [...distance].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
    // The sample is big enough for a real route, not a neighbour.
    expect(hops).toBeGreaterThanOrEqual(4);

    const result = await importedConnector.executeRemoteQuery({
      kind: "remote",
      connectorId: importedConnector.id,
      sourceId,
      sourceName: dataset.name,
      operation: { kind: "path", sources: [{ id: start, label: "start" }], targets: [{ id: far, label: "far" }] },
    });
    const ids = result.payload.nodes.map((node) => String(node.id));
    expect(ids[0]).toBe(start);
    expect(ids.at(-1)).toBe(far);
    expect(ids).toHaveLength(hops + 1);
    expect(result.payload.links).toHaveLength(hops);
    const dropLinks = new Set(dataset.payload.links.map((link) => link.id));
    result.payload.links.forEach((link, index) => {
      expect(dropLinks.has(link.id)).toBe(true);
      expect(new Set([String(link.source), String(link.target)])).toEqual(new Set([ids[index], ids[index + 1]]));
    });
  });

  it("agrees with the oracle on every reachable node's distance from the busiest node", () => {
    const { dataset } = drop();
    const [busiest] = [...dataset.index.adjacency].reduce((best, entry) =>
      entry[1].length > best[1].length ? entry : best,
    );
    const distance = distancesFrom(dataset, busiest);
    expect(distance.size).toBeGreaterThan(50);
    for (const [id, hops] of distance) {
      const result = findDatasetPath(dataset, [busiest], [id]);
      expect(result.outcome).toBe("found");
      if (result.outcome === "found") expect(result.path.steps).toHaveLength(hops);
    }
  });

  it("says notFound for a node with no links, and stopped-at-the-limit when the hops run out", () => {
    const { dataset } = drop();
    const linked = new Set(dataset.payload.links.flatMap((link) => [String(link.source), String(link.target)]));
    const lone = dataset.payload.nodes.map((node) => String(node.id)).find((id) => !linked.has(id))!;
    const start = String(dataset.payload.links[0]!.source);
    expect(findDatasetPath(dataset, [start], [lone]).outcome).toBe("notFound");
    expect(shortestPath(dataset, [start], [lone])).toEqual({ nodes: [], links: [] });

    const distance = distancesFrom(dataset, start);
    const [far, hops] = [...distance].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
    expect(findDatasetPath(dataset, [start], [far], { maxHops: hops - 1 }).outcome).toBe("budgetExceeded");
    expect(findDatasetPath(dataset, [start], [far], { maxHops: hops }).outcome).toBe("found");
  });

  it("stops at the time budget on the drop's graph", () => {
    const { dataset } = drop();
    const start = String(dataset.payload.links[0]!.source);
    const [far] = [...distancesFrom(dataset, start)].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
    let t = 0;
    const clock = () => (t += 1_000) - 1_000;
    expect(findDatasetPath(dataset, [start], [far], { timeBudgetMs: 1_500, now: clock }).outcome).toBe(
      "budgetExceeded",
    );
  });

  it("routes around a busy node when it is a hub, and keeps the sample's nodes under the default hub degree", () => {
    const { dataset } = drop();
    const degrees = [...dataset.index.adjacency.values()].map((entries) => entries.length);
    expect(Math.max(...degrees)).toBeLessThan(DATASET_PATH_LIMITS.hubDegree);

    const [busiest] = [...dataset.index.adjacency].reduce((best, entry) =>
      entry[1].length > best[1].length ? entry : best,
    );
    // Two of its neighbours: the route between them through it is 2 links; without it, longer or none.
    const [left, right] = dataset.index.adjacency.get(busiest)!.map((entry) => entry.neighborId);
    const through = findDatasetPath(dataset, [left!], [right!]);
    const around = findDatasetPath(dataset, [left!], [right!], { hubs: new Set([busiest]) });
    if (through.outcome === "found" && around.outcome === "found") {
      expect(around.path.nodes).not.toContain(busiest);
      expect(around.path.steps.length).toBeGreaterThanOrEqual(through.path.steps.length);
    } else {
      expect(through.outcome).toBe("found");
    }
  });
});
