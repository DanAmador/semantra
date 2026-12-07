import {
  createBrainCore,
  pathfindingFeature,
  type SemanticLinkAttributes,
  type SemanticNodeAttributes,
} from "@semantra/core";
import { describe, expect, it } from "vitest";

type N = SemanticNodeAttributes;
type L = SemanticLinkAttributes;

const node = (id: string, active = true): N => ({
  id,
  label: id,
  active,
});

const link = (
  id: string,
  source: string,
  target: string,
  active = true
): L => ({
  id,
  source,
  target,
  active,
});

/**
 * Diamond graph: a -> b -> d, a -> c -> d.
 * Exactly two simple paths from a to d within depth 3.
 */
const buildDiamondCore = () => {
  const core = createBrainCore<N, L>();
  core.mutate.addNode("a", node("a"));
  core.mutate.addNode("b", node("b"));
  core.mutate.addNode("c", node("c"));
  core.mutate.addNode("d", node("d"));
  core.mutate.addEdge("a-b", "a", "b", link("a-b", "a", "b"));
  core.mutate.addEdge("b-d", "b", "d", link("b-d", "b", "d"));
  core.mutate.addEdge("a-c", "a", "c", link("a-c", "a", "c"));
  core.mutate.addEdge("c-d", "c", "d", link("c-d", "c", "d"));
  return core;
};

describe("pathfindingFeature: findAllPaths", () => {
  it("returns exactly 2 paths for a diamond graph within maxDepth", () => {
    const core = buildDiamondCore();
    const feature = pathfindingFeature(core);

    const result = feature.findAllPaths("a", "d", { maxDepth: 3 });

    expect(result.truncated).toBe(false);
    expect(result.paths).toHaveLength(2);
    const sorted = result.paths.map((p) => p.join(">")).sort();
    expect(sorted).toEqual(["a>b>d", "a>c>d"]);
  });

  it("returns an empty, non-truncated result for missing endpoints without throwing", () => {
    const core = buildDiamondCore();
    const feature = pathfindingFeature(core);

    expect(() =>
      feature.findAllPaths("a", "ghost", { maxDepth: 3 })
    ).not.toThrow();
    expect(feature.findAllPaths("a", "ghost", { maxDepth: 3 })).toEqual({
      paths: [],
      truncated: false,
    });
    expect(feature.findAllPaths("ghost", "d", { maxDepth: 3 })).toEqual({
      paths: [],
      truncated: false,
    });
  });

  it("truncates and flags `truncated: true` when paths exceed `limit`", () => {
    const core = createBrainCore<N, L>();
    core.mutate.addNode("s", node("s"));
    core.mutate.addNode("t", node("t"));
    // 5 parallel single-hop paths from s to t, limit 3.
    for (let i = 0; i < 5; i++) {
      const mid = `m${i}`;
      core.mutate.addNode(mid, node(mid));
      core.mutate.addEdge(`s-${mid}`, "s", mid, link(`s-${mid}`, "s", mid));
      core.mutate.addEdge(`${mid}-t`, mid, "t", link(`${mid}-t`, mid, "t"));
    }
    const feature = pathfindingFeature(core);

    const result = feature.findAllPaths("s", "t", { maxDepth: 3, limit: 3 });

    expect(result.truncated).toBe(true);
    expect(result.paths).toHaveLength(3);
  });
});

describe("pathfindingFeature: findShortestPath", () => {
  it("returns a length-2 node path with the correct edge keys", () => {
    const core = buildDiamondCore();
    const feature = pathfindingFeature(core);

    const result = feature.findShortestPath("a", "d");

    expect(result).not.toBeNull();
    expect(result!.nodeIds).toHaveLength(3);
    expect(result!.nodeIds[0]).toBe("a");
    expect(result!.nodeIds[result!.nodeIds.length - 1]).toBe("d");
    expect(result!.edgeKeys).toHaveLength(2);
    // Every edge key must be a real edge connecting consecutive nodes.
    for (let i = 0; i < result!.nodeIds.length - 1; i++) {
      const edgeKey = result!.edgeKeys[i];
      expect(core.algorithmGraph.hasEdge(edgeKey)).toBe(true);
      const extremities = core.algorithmGraph.extremities(edgeKey);
      expect(extremities).toEqual(
        expect.arrayContaining([result!.nodeIds[i], result!.nodeIds[i + 1]])
      );
    }
  });

  it("returns null for missing endpoints without throwing", () => {
    const core = buildDiamondCore();
    const feature = pathfindingFeature(core);

    expect(() => feature.findShortestPath("a", "ghost")).not.toThrow();
    expect(feature.findShortestPath("a", "ghost")).toBeNull();
    expect(feature.findShortestPath("ghost", "d")).toBeNull();
  });

  it("respects the weighted option using dijkstra edge weights", () => {
    const core = createBrainCore<N, L>();
    core.mutate.addNode("a", node("a"));
    core.mutate.addNode("b", node("b"));
    core.mutate.addNode("c", node("c"));
    core.mutate.addNode("d", node("d"));
    // Direct a->d is expensive; a->b->c->d is cheap when weighted.
    core.mutate.addEdge("a-d", "a", "d", {
      ...link("a-d", "a", "d"),
      weight: 100,
    });
    core.mutate.addEdge("a-b", "a", "b", { ...link("a-b", "a", "b"), weight: 1 });
    core.mutate.addEdge("b-c", "b", "c", { ...link("b-c", "b", "c"), weight: 1 });
    core.mutate.addEdge("c-d", "c", "d", { ...link("c-d", "c", "d"), weight: 1 });
    const feature = pathfindingFeature(core);

    const unweighted = feature.findShortestPath("a", "d");
    expect(unweighted!.nodeIds).toEqual(["a", "d"]);

    const weighted = feature.findShortestPath("a", "d", { weighted: true });
    expect(weighted!.nodeIds).toEqual(["a", "b", "c", "d"]);
  });
});
