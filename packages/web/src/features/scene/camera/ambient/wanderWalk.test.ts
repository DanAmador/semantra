import { describe, expect, it } from "vitest";

import { EMPTY_TRAIL, nextRandomNode, nextTrailStep, type TrailState } from "./wanderWalk";

/** An undirected graph from its links. */
const graphOf = (links: ReadonlyArray<readonly [string, string]>) => {
  const map = new Map<string, string[]>();
  const add = (a: string, b: string) => map.set(a, [...(map.get(a) ?? []), b]);
  for (const [a, b] of links) {
    add(a, b);
    add(b, a);
  }
  return (id: string) => map.get(id) ?? [];
};

const first = () => 0;

/** `count` hops of Trails from `state`, with the first choice each time. */
const walk = (ids: readonly string[], neighbours: (id: string) => readonly string[], count: number, from: TrailState = EMPTY_TRAIL) => {
  const visits: (string | null)[] = [];
  let state = from;
  for (let i = 0; i < count; i += 1) {
    const step = nextTrailStep(state, ids, neighbours, first);
    visits.push(step.next);
    state = step.state;
  }
  return { visits, state };
};

describe("Wander's Trails walk (#150)", () => {
  // a - b - c, and b - d: c is a dead end, then d is b's other branch. e stands alone.
  const ids = ["a", "b", "c", "d", "e"];
  const neighbours = graphOf([
    ["a", "b"],
    ["b", "c"],
    ["b", "d"],
  ]);

  it("walks to a neighbour it has not visited", () => {
    const start = { current: "a", stack: [], visited: new Set(["a"]) };
    const step = nextTrailStep(start, ids, neighbours, first);
    expect(step.next).toBe("b");
    expect(step.state.stack).toEqual(["a"]);
  });

  it("backs up the trail at a dead end, to the nearest node with a neighbour left", () => {
    const atDeadEnd = { current: "c", stack: ["a", "b"], visited: new Set(["a", "b", "c"]) };
    const step = nextTrailStep(atDeadEnd, ids, neighbours, first);
    expect(step.next).toBe("d");
    expect(step.state.stack).toEqual(["a", "b"]);
  });

  it("repeats no node until every one is visited, then starts over", () => {
    const { visits } = walk(ids, neighbours, ids.length + 1);
    const round = visits.slice(0, ids.length);
    expect(round).toEqual(["a", "b", "c", "d", "e"]);
    expect(new Set(round).size).toBe(ids.length);
    // A new round starts anywhere but where it stands.
    expect(visits[ids.length]).not.toBe("e");
  });

  it("leaves out a node the Scene stopped showing, and backs up when the current one goes", () => {
    const state = { current: "c", stack: ["a", "b"], visited: new Set(["a", "b", "c"]) };
    const step = nextTrailStep(state, ["a", "b", "d"], neighbours, first);
    expect(step.next).toBe("d");
  });

  it("has nowhere to go in an empty Scene", () => {
    expect(nextTrailStep(EMPTY_TRAIL, [], neighbours).next).toBeNull();
  });
});

describe("Wander's Random jump (#150)", () => {
  it("jumps to any shown node but the current one", () => {
    const ids = ["a", "b", "c"];
    for (const r of [0, 0.4, 0.99]) {
      const next = nextRandomNode("b", ids, () => r);
      expect(next).not.toBe("b");
      expect(ids).toContain(next);
    }
  });

  it("stays on the only node, and has none in an empty Scene", () => {
    expect(nextRandomNode("a", ["a"])).toBe("a");
    expect(nextRandomNode(null, [])).toBeNull();
  });
});
