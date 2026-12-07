import { beforeEach, describe, expect, it } from "vitest";

import { groupingMembershipFor } from "./groupings/activeGroupings";
import { emptyPathStops, pathStopNodeIds, resolvePathRoute, routeThroughNodes } from "./pathRoute";
import { resolveSource } from "./pipelineResolver";
import { evaluatePipelineCached } from "./pipelineResolvers";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { byId, inGroup, pathThrough, type Source } from "@/entities/query/model/derivedQuery";
import type { GroupingSpec } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { serializeSource } from "@/features/scene/query-explorer/builder/serializeProducer";

type Brain = ReturnType<typeof createGraphologyBrain>;

/**
 * An engine in miniature: parts a–f touching in a chain a–b–c–d, and e–f; the Group g contains
 * a and d, so a path that may walk `contains` would cut a–g–d.
 */
const engine = (): Brain => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b", "c", "d", "e", "f", "g"]) {
    brain.mutate.addNode(id, { id, label: id.toUpperCase(), type: id === "g" ? "Group" : "Part", active: true });
  }
  const link = (source: string, target: string, type = "contact") =>
    brain.mutate.addEdge(`${source}-${target}`, source, target, { id: `${source}-${target}`, source, target, type, active: true });
  link("a", "b");
  link("b", "c");
  link("c", "d");
  link("e", "f");
  link("g", "a", "contains");
  link("g", "d", "contains");
  return brain;
};

const sorted = (set: Set<string>) => [...set].sort();

describe("routeThroughNodes (#152, #148)", () => {
  it("finds the shortest route from one node to the next, never walking containment", () => {
    const route = routeThroughNodes(engine(), [["a"], ["d"]], { avoid: ["contains"] });
    expect(sorted(route.nodes)).toEqual(["a", "b", "c", "d"]);
    expect(sorted(route.edges)).toEqual(["a-b", "b-c", "c-d"]);
  });

  it("walks containment only when it is not avoided", () => {
    const route = routeThroughNodes(engine(), [["a"], ["d"]]);
    expect(sorted(route.nodes)).toEqual(["a", "d", "g"]);
  });

  it("runs through several stops in order", () => {
    const route = routeThroughNodes(engine(), [["a"], ["c"], ["b"]], { avoid: ["contains"] });
    expect(sorted(route.edges)).toEqual(["a-b", "b-c"]);
  });

  it("joins a Group to the next from its nearest members", () => {
    const route = routeThroughNodes(engine(), [["a", "b"], ["d"]], { avoid: ["contains"] });
    expect(sorted(route.nodes)).toEqual(["b", "c", "d"]);
  });

  it("joins one stop's members to each other", () => {
    const route = routeThroughNodes(engine(), [["a", "c", "d"]], { avoid: ["contains"] });
    expect(sorted(route.nodes)).toEqual(["a", "b", "c", "d"]);
    expect(sorted(route.edges)).toEqual(["a-b", "b-c", "c-d"]);
  });

  it("skips a stop that no route reaches", () => {
    const route = routeThroughNodes(engine(), [["a"], ["e"], ["c"]], { avoid: ["contains"] });
    expect(sorted(route.edges)).toEqual([]);
    expect(sorted(routeThroughNodes(engine(), [["a"], ["b"], ["e"]], { avoid: ["contains"] }).edges)).toEqual(["a-b"]);
  });

  it("finds no route when a stop has no node on the graph, rather than skipping it", () => {
    const route = routeThroughNodes(engine(), [["a"], ["zzz"], ["d"]], { avoid: ["contains"] });
    expect(route.edges.size).toBe(0);
    expect(route.nodes.size).toBe(0);
  });

  it("is found again when the graph changes: a new shortcut shortens it", () => {
    const brain = engine();
    brain.mutate.addEdge("a-d", "a", "d", { id: "a-d", source: "a", target: "d", type: "contact", active: true });
    expect(sorted(routeThroughNodes(brain, [["a"], ["d"]], { avoid: ["contains"] }).edges)).toEqual(["a-d"]);
  });
});

describe("the path Source", () => {
  it("resolves through the pipeline like any other Source", () => {
    const resolved = resolveSource(engine(), pathThrough([["a"], ["d"]], ["contains"]));
    expect(sorted(resolved.nodes)).toEqual(["a", "b", "c", "d"]);
    expect(sorted(resolved.edges)).toEqual(["a-b", "b-c", "c-d"]);
  });

  it("prints its stops in order on a query line", () => {
    expect(serializeSource(pathThrough([["a"], ["b", "c"]]), () => undefined)).toBe(
      "path entity:a to (entity:b or entity:c)",
    );
  });
});

/** A diamond with a tail: s joins t by two routes of two links (s-l-t and s-r-t), and t-u. */
const diamond = (): Brain => {
  const brain = createGraphologyBrain();
  for (const id of ["s", "l", "r", "t", "u"]) brain.mutate.addNode(id, { id, label: id, type: "Part", active: true });
  const link = (source: string, target: string, type = "contact") =>
    brain.mutate.addEdge(`${source}-${target}`, source, target, { id: `${source}-${target}`, source, target, type, active: true });
  link("s", "l");
  link("s", "r");
  link("l", "t");
  link("r", "t");
  link("t", "u");
  return brain;
};

describe("a path's stops are Sources (#233)", () => {
  it("goes via a middle stop: three stops in order", () => {
    const route = resolvePathRoute(engine(), pathThrough([byId(["a"]), byId(["d"]), byId(["b"])], ["contains"]));
    expect(sorted(route.edges)).toEqual(["a-b", "b-c", "c-d"]);
  });

  it("never walks an avoided relation", () => {
    const brain = engine();
    expect(sorted(resolvePathRoute(brain, pathThrough([["a"], ["d"]])).nodes)).toEqual(["a", "d", "g"]);
    expect(sorted(resolvePathRoute(brain, pathThrough([["a"], ["d"]], ["contains"])).nodes)).toEqual(["a", "b", "c", "d"]);
  });

  it("drops a route longer than the hop limit", () => {
    const brain = engine();
    expect(resolvePathRoute(brain, pathThrough([["a"], ["d"]], ["contains"], { maxHops: 2 })).edges.size).toBe(0);
    expect(sorted(resolvePathRoute(brain, pathThrough([["a"], ["d"]], ["contains"], { maxHops: 3 })).edges)).toEqual([
      "a-b",
      "b-c",
      "c-d",
    ]);
    // Each leg is held to the limit on its own: a-b fits, b to d does not.
    expect(sorted(resolvePathRoute(brain, pathThrough([["a"], ["b"], ["d"]], ["contains"], { maxHops: 1 })).edges)).toEqual([
      "a-b",
    ]);
  });

  it("keeps one shortest route by default, and every one with routes all", () => {
    const one = resolvePathRoute(diamond(), pathThrough([["s"], ["u"]]));
    expect(one.edges.size).toBe(3);
    const all = resolvePathRoute(diamond(), pathThrough([["s"], ["u"]], [], { routes: "all" }));
    expect(sorted(all.edges)).toEqual(["l-t", "r-t", "s-l", "s-r", "t-u"]);
    expect(sorted(all.nodes)).toEqual(["l", "r", "s", "t", "u"]);
  });

  it("joins one stop's members by every shortest route with routes all", () => {
    const all = resolvePathRoute(diamond(), pathThrough([["s", "t"]], [], { routes: "all" }));
    expect(sorted(all.edges)).toEqual(["l-t", "r-t", "s-l", "s-r"]);
  });

  it("reads a stop of any Source kind", () => {
    const route = resolvePathRoute(engine(), pathThrough([{ kind: "byKind", nodeKind: "Group" }, byId(["c"])]));
    expect(sorted(route.nodes)).toEqual(["c", "d", "g"]);
  });

  it("reads a stop saved before #233 as a list of ids", () => {
    const legacy = { kind: "path", stops: [["a"], ["d"]], avoid: ["contains"] } as unknown as Source;
    const resolved = resolveSource(engine(), legacy);
    expect(sorted(resolved.edges)).toEqual(["a-b", "b-c", "c-d"]);
  });

  it("builds byId stops from id lists, so pathThrough keeps working", () => {
    expect(pathThrough([["a"], ["b", "c"]], ["contains"])).toEqual({
      kind: "path",
      stops: [byId(["a"]), byId(["b", "c"])],
      avoid: ["contains"],
    });
  });

  it("names each stop's nodes on the graph, and the stops that are empty", () => {
    const path = pathThrough([["a"], ["zzz"], ["b", "c"]]);
    expect(pathStopNodeIds(engine(), path)).toEqual([["a"], [], ["b", "c"]]);
    expect(emptyPathStops(engine(), path)).toEqual([{ index: 1, stop: byId(["zzz"]), reason: "no-nodes" }]);
  });
});

/**
 * Two teams of three either side of a gap: red a1-a2-a3, blue b1-b2-b3, joined a3-m-b1. Each
 * team is a Group of a `team` Grouping (three members, so neither folds into "other").
 */
const teams = (): Brain => {
  const brain = createGraphologyBrain();
  const node = (id: string, team?: string, squad?: string) =>
    brain.mutate.addNode(id, {
      id,
      label: id,
      type: "Person",
      active: true,
      properties: { ...(team ? { team } : {}), ...(squad ? { squad } : {}) },
    });
  node("a1", "red", "x");
  node("a2", "red", "x");
  node("a3", "red", "x");
  node("b1", "blue");
  node("b2", "blue");
  node("b3", "blue");
  node("m");
  const link = (source: string, target: string) =>
    brain.mutate.addEdge(`${source}-${target}`, source, target, { id: `${source}-${target}`, source, target, type: "knows", active: true });
  link("a1", "a2");
  link("a2", "a3");
  link("a3", "m");
  link("m", "b1");
  link("b1", "b2");
  link("b2", "b3");
  return brain;
};

const BY_TEAM: GroupingSpec = { keys: [{ kind: "field", field: "team" }] };

const groupId = (brain: Brain, spec: GroupingSpec, label: string): string => {
  const group = groupingMembershipFor(brain, spec).membership.groups.find((entry) => entry.label === label);
  if (!group) throw new Error(`no Group ${label}`);
  return group.id;
};

describe("the inGroup Source (#232) and Group stops (#233)", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
  });

  it("resolves to a Group's members through the Grouping's membership", () => {
    const brain = teams();
    const line = setLiveGrouping(BY_TEAM);
    const red = groupId(brain, BY_TEAM, "red");
    expect(sorted(resolveSource(brain, inGroup(line.id, red)).nodes)).toEqual(["a1", "a2", "a3"]);
  });

  it("holds every node at any depth under a parent Group", () => {
    const brain = teams();
    const spec: GroupingSpec = { keys: [{ kind: "field", field: "team" }, { kind: "field", field: "squad" }] };
    const line = setLiveGrouping(spec);
    const red = groupId(brain, spec, "red");
    expect(groupingMembershipFor(brain, spec).membership.groups.some((group) => group.parentId === red)).toBe(true);
    expect(sorted(resolveSource(brain, inGroup(line.id, red)).nodes)).toEqual(["a1", "a2", "a3"]);
  });

  it("still resolves while its Grouping line is switched off", () => {
    const brain = teams();
    const line = setLiveGrouping(BY_TEAM);
    const red = groupId(brain, BY_TEAM, "red");
    useNamedQueryStore.getState().setEnabled(line.id, false);
    expect(sorted(resolveSource(brain, inGroup(line.id, red)).nodes)).toEqual(["a1", "a2", "a3"]);
  });

  it("resolves to nothing once its line is deleted, its Group is missing or its key changed", () => {
    const brain = teams();
    const line = setLiveGrouping(BY_TEAM);
    const red = groupId(brain, BY_TEAM, "red");
    expect(resolveSource(brain, inGroup(line.id, "field:team=green")).nodes.size).toBe(0);
    const path = pathThrough([inGroup(line.id, "field:team=green"), byId(["m"])]);
    expect(emptyPathStops(brain, path)).toEqual([{ index: 0, stop: inGroup(line.id, "field:team=green"), reason: "group-gone" }]);

    const store = useNamedQueryStore.getState();
    store.upsert({ ...store.queries.find((query) => query.id === line.id)!, producer: { ...line.producer, keys: [{ kind: "field", field: "squad" }] } });
    expect(resolveSource(brain, inGroup(line.id, red)).nodes.size).toBe(0);

    useNamedQueryStore.getState().removeByHandle(line.handle);
    expect(resolveSource(brain, inGroup(line.id, red)).nodes.size).toBe(0);
    expect(emptyPathStops(brain, pathThrough([inGroup(line.id, red)]))).toEqual([
      { index: 0, stop: inGroup(line.id, red), reason: "line-gone" },
    ]);
  });

  it("routes from one Group to the next, and follows the Group when its members change", () => {
    const brain = teams();
    const line = setLiveGrouping(BY_TEAM);
    const path = pathThrough([inGroup(line.id, groupId(brain, BY_TEAM, "red")), inGroup(line.id, groupId(brain, BY_TEAM, "blue"))]);
    expect(sorted(evaluatePipelineCached(brain, path, []).edges)).toEqual(["a3-m", "m-b1"]);
    expect(pathStopNodeIds(brain, path)).toEqual([["a1", "a2", "a3"], ["b1", "b2", "b3"]]);

    // A new blue member next to the red team: the route now ends there.
    brain.mutate.addNode("b0", { id: "b0", label: "b0", type: "Person", active: true, properties: { team: "blue" } });
    brain.mutate.addEdge("a3-b0", "a3", "b0", { id: "a3-b0", source: "a3", target: "b0", type: "knows", active: true });
    expect(sorted(evaluatePipelineCached(brain, path, []).edges)).toEqual(["a3-b0"]);
  });

  it("re-finds a cached Group stop when the Grouping's key changes", () => {
    const brain = teams();
    const line = setLiveGrouping(BY_TEAM);
    const red = inGroup(line.id, groupId(brain, BY_TEAM, "red"));
    expect(evaluatePipelineCached(brain, red, []).nodes.size).toBe(3);
    const store = useNamedQueryStore.getState();
    store.upsert({ ...store.queries.find((query) => query.id === line.id)!, producer: { ...line.producer, keys: [{ kind: "field", field: "squad" }] } });
    expect(evaluatePipelineCached(brain, red, []).nodes.size).toBe(0);
  });
});
