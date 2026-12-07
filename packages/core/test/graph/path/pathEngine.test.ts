// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import {
  findPath,
  findPathSync,
  type FrontierRow,
  type PathFrontier,
} from "../../../src/graph/path/pathEngine";

type Edge = [from: string, relation: string, to: string];

/** A frontier over a small directed edge list, links readable both ways; counts its calls. */
const frontierOf = (edges: readonly Edge[]) => {
  const calls: string[][] = [];
  const frontier: PathFrontier = (ids) => {
    calls.push([...ids]);
    const rows: FrontierRow[] = [];
    for (const id of ids) {
      edges.forEach(([a, relation, b], index) => {
        if (a === id) rows.push({ from: id, neighbor: b, relation, direction: "out", linkId: `l${index}` });
        if (b === id) rows.push({ from: id, neighbor: a, relation, direction: "in", linkId: `l${index}` });
      });
    }
    return { rows, truncated: false };
  };
  return { frontier, calls };
};

/** a -> b -> c -> d -> e, and a separate island x -> y. */
const CHAIN: Edge[] = [
  ["a", "r1", "b"],
  ["b", "r2", "c"],
  ["c", "r3", "d"],
  ["d", "r4", "e"],
  ["x", "r9", "y"],
];

describe("the path engine", () => {
  describe("found", () => {
    it("finds the route and orders it source to target, with each link's real direction", () => {
      const { frontier } = frontierOf(CHAIN);
      const result = findPathSync(["a"], ["e"], frontier);
      expect(result.outcome).toBe("found");
      if (result.outcome !== "found") return;
      expect(result.path.nodes).toEqual(["a", "b", "c", "d", "e"]);
      expect(result.path.steps.map((s) => [s.from, s.to, s.relation, s.direction, s.linkId])).toEqual([
        ["a", "b", "r1", "out", "l0"],
        ["b", "c", "r2", "out", "l1"],
        ["c", "d", "r3", "out", "l2"],
        ["d", "e", "r4", "out", "l3"],
      ]);
    });

    it("follows links against their direction when asked for either way", () => {
      const { frontier } = frontierOf(CHAIN);
      const result = findPathSync(["e"], ["b"], frontier);
      expect(result.outcome).toBe("found");
      if (result.outcome !== "found") return;
      expect(result.path.nodes).toEqual(["e", "d", "c", "b"]);
      expect(result.path.steps.every((s) => s.direction === "in")).toBe(true);
    });

    it("finds the shortest route when a longer one exists", () => {
      const { frontier } = frontierOf([...CHAIN, ["a", "short", "d"]]);
      const result = findPathSync(["a"], ["e"], frontier);
      expect(result.outcome === "found" && result.path.nodes).toEqual(["a", "d", "e"]);
    });

    it("answers an end on both sides with one node and no frontier call", () => {
      const { frontier, calls } = frontierOf(CHAIN);
      expect(findPathSync(["q", "c"], ["c"], frontier)).toEqual({
        outcome: "found",
        path: { nodes: ["c"], steps: [] },
      });
      expect(calls).toEqual([]);
    });

    it("runs the same search with an async frontier", async () => {
      const { frontier } = frontierOf(CHAIN);
      const result = await findPath(["a"], ["e"], async (ids, side) => frontier(ids, side));
      expect(result.outcome === "found" && result.path.nodes).toEqual(["a", "b", "c", "d", "e"]);
    });

    it("refuses an async frontier in the sync runner", () => {
      expect(() =>
        findPathSync(["a"], ["e"], async () => ({ rows: [], truncated: false })),
      ).toThrow(/synchronous/);
    });

    it("routes around a hub but still ends at one", () => {
      // a -> hub -> e is shorter, but the hub is skipped on the way; a -> b -> c -> d -> e is used.
      const edges: Edge[] = [...CHAIN, ["a", "h", "hub"], ["hub", "h", "e"]];
      const { frontier } = frontierOf(edges);
      const around = findPathSync(["a"], ["e"], frontier, { hubs: new Set(["hub"]) });
      expect(around.outcome === "found" && around.path.nodes).toEqual(["a", "b", "c", "d", "e"]);
      const toHub = findPathSync(["b"], ["hub"], frontier, { hubs: (id) => id === "hub" });
      expect(toHub.outcome === "found" && toHub.path.nodes).toEqual(["b", "a", "hub"]);
    });

    it("follows links only forward when asked, and skips avoided relations", () => {
      const { frontier } = frontierOf(CHAIN);
      expect(findPathSync(["e"], ["a"], frontier, { direction: "forward" }).outcome).toBe("notFound");
      expect(findPathSync(["a"], ["e"], frontier, { direction: "forward" }).outcome).toBe("found");
      expect(findPathSync(["a"], ["e"], frontier, { avoidRelations: ["r3"] }).outcome).toBe("notFound");
    });

    it("keeps the order the scorer returns", () => {
      // Two equal routes a -> b -> z and a -> c -> z: the scorer puts c first.
      const { frontier } = frontierOf([["a", "r", "b"], ["a", "r", "c"], ["b", "r", "z"], ["c", "r", "z"]]);
      const scorer = (rows: readonly FrontierRow[]) =>
        [...rows].sort((x, y) => (x.neighbor === "c" ? -1 : y.neighbor === "c" ? 1 : 0));
      const result = findPathSync(["a"], ["z", "q"], frontier, { scorer });
      expect(result.outcome === "found" && result.path.nodes).toEqual(["a", "c", "z"]);
    });
  });

  describe("no path", () => {
    it("says notFound when a side runs dry with nothing cut", () => {
      const { frontier } = frontierOf(CHAIN);
      expect(findPathSync(["a"], ["y"], frontier).outcome).toBe("notFound");
    });

    it("says notFound for no ends at all, without a frontier call", () => {
      const { frontier, calls } = frontierOf(CHAIN);
      expect(findPathSync([], ["a"], frontier).outcome).toBe("notFound");
      expect(findPathSync(["a"], [""], frontier).outcome).toBe("notFound");
      expect(calls).toEqual([]);
    });

    it("skipping a hub is a rule, not a limit: still notFound", () => {
      const { frontier } = frontierOf([["a", "r", "hub"], ["hub", "r", "z"]]);
      expect(findPathSync(["a"], ["z"], frontier, { hubs: new Set(["hub"]) }).outcome).toBe("notFound");
    });
  });

  describe("stopped at the limit", () => {
    it("stops at the hop limit with budgetExceeded, never a false notFound", () => {
      const { frontier } = frontierOf(CHAIN);
      // a..e is 4 links; 3 steps cannot reach it, and nothing ran dry.
      expect(findPathSync(["a"], ["e"], frontier, { maxHops: 3 }).outcome).toBe("budgetExceeded");
      expect(findPathSync(["a"], ["e"], frontier, { maxHops: 4 }).outcome).toBe("found");
    });

    it("stops at the time budget with budgetExceeded", () => {
      const { frontier, calls } = frontierOf(CHAIN);
      // Each clock read moves 10 ms; the 15 ms budget is spent after the first step.
      let t = 0;
      const now = () => (t += 10) - 10;
      expect(findPathSync(["a"], ["e"], frontier, { timeBudgetMs: 15, now }).outcome).toBe("budgetExceeded");
      expect(calls).toHaveLength(1);
    });

    it("finds the route when the clock stands still", () => {
      const { frontier } = frontierOf(CHAIN);
      expect(findPathSync(["a"], ["e"], frontier, { timeBudgetMs: 15, now: () => 0 }).outcome).toBe("found");
    });

    it("counts a cut frontier as a limit", () => {
      // a has two neighbours; with one expanded per step the dead end b is kept and c dropped.
      const { frontier } = frontierOf([["a", "r", "b"], ["a", "r", "c"], ["c", "r", "z"], ["q", "r", "z"]]);
      const result = findPathSync(["a"], ["z", "q"], frontier, { maxFrontier: 1, maxHops: 6 });
      expect(result.outcome).toBe("budgetExceeded");
    });

    it("counts a source's own row cap and a scorer's cut as limits", () => {
      const { frontier } = frontierOf([["a", "r", "b"], ["a", "r", "c"]]);
      const capped: PathFrontier = (ids, side) => ({ ...(frontier(ids, side) as { rows: FrontierRow[] }), truncated: true });
      expect(findPathSync(["a"], ["z"], capped).outcome).toBe("budgetExceeded");
      const cut = (rows: readonly FrontierRow[]) => rows.slice(0, 1);
      expect(findPathSync(["a"], ["z"], frontier, { scorer: cut }).outcome).toBe("budgetExceeded");
    });

    it("throws when aborted", async () => {
      const { frontier } = frontierOf(CHAIN);
      const controller = new AbortController();
      controller.abort();
      await expect(findPath(["a"], ["e"], frontier, { signal: controller.signal })).rejects.toThrow();
    });
  });
});
