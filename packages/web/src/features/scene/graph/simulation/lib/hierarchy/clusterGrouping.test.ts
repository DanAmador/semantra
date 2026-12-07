import { beforeEach, describe, expect, it } from "vitest";

import { currentArrangeLayout } from "./arrangeLayout";
import {
  CLUSTER_GROUPED_Z_SHARE,
  clusterCohesionContribution,
  cohesionScale,
  currentClusterGrouping,
  groupedClusterTargets,
  selectClusterLineKey,
} from "./clusterGrouping";


import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { setLiveGrouping, setGroupingFlag } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { FORCE_TYPES } from "@/features/scene/graph/simulation/domain/forceEngine/forceTypes";
import type { ForceSpec } from "@/features/scene/graph/simulation/domain/forceEngine/types";
import { DEFAULT_GROUP_COHESION } from "@/shared/store/simulationConfigStore";

type Brain = ReturnType<typeof createGraphologyBrain>;

/** Ten code nodes in two folders and two communities that cut across them, plus one loose node. */
const codeGraph = (): Brain => {
  const brain = createGraphologyBrain();
  const place = (id: string, folder: string, community: number) =>
    brain.mutate.addNode(id, {
      id,
      label: id,
      type: "code",
      active: true,
      properties: { source_file: `src/${folder}/${id}.ts`, community },
    });
  for (const id of ["a1", "a2", "a3"]) place(id, "app", 1);
  for (const id of ["b1", "b2"]) place(id, "app", 2);
  for (const id of ["c1", "c2"]) place(id, "lib", 1);
  for (const id of ["d1", "d2", "d3"]) place(id, "lib", 2);
  brain.mutate.addNode("loose", { id: "loose", label: "loose", type: "code", active: true, properties: {} });
  return brain;
};

const folder = { kind: "folder" } as const;
const community = { kind: "field", field: "community" } as const;
const queries = () => useNamedQueryStore.getState().queries;

beforeEach(() => useNamedQueryStore.getState().clear());

describe("currentClusterGrouping: what the Cluster preset packs (#116)", () => {
  it("is null with no Grouping, so Cluster keeps its default category", () => {
    expect(currentClusterGrouping(codeGraph(), queries())).toBeNull();
    expect(selectClusterLineKey(queries())).toBe("");
  });

  it("packs the Grouping holding Arrange", () => {
    const brain = codeGraph();
    const line = setLiveGrouping({ keys: [community] });
    const grouping = currentClusterGrouping(brain, queries())!;
    expect(grouping.key).toContain(line.id);
    expect(grouping.innerGroupOf("a1")).toBe(grouping.innerGroupOf("c1"));
    expect(grouping.innerGroupOf("a1")).not.toBe(grouping.innerGroupOf("b1"));
    expect(selectClusterLineKey(queries())).toContain(line.id);
  });

  it("falls back to the Grouping the territories draw when Arrange is off", () => {
    const brain = codeGraph();
    const line = setLiveGrouping({ keys: [folder] });
    setGroupingFlag(line.id, "arrange", false);
    const grouping = currentClusterGrouping(brain, queries())!;
    expect(grouping.key).toContain(line.id);
    expect(grouping.innerGroupOf("a1")).not.toBe(grouping.innerGroupOf("c1"));
    expect(selectClusterLineKey(queries())).toContain(line.id);

    setGroupingFlag(line.id, "outline", false);
    expect(currentClusterGrouping(brain, queries())).toBeNull();
    expect(selectClusterLineKey(queries())).toBe("");
  });

  it("the line key changes when the Group by changes", () => {
    setLiveGrouping({ keys: [folder] });
    const first = selectClusterLineKey(queries());
    setLiveGrouping({ keys: [community] });
    expect(selectClusterLineKey(queries())).not.toBe(first);
  });
});

describe("groupedClusterTargets", () => {
  it("packs every node of the brain, the ones in no Group as one more Group, and caches by spacing", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [community] });
    const grouping = currentClusterGrouping(brain, queries())!;
    const first = groupedClusterTargets(grouping, brain, 100);
    expect(first.targets.size).toBe(brain.graph.order);
    expect(first.targets.get("loose")).toBeDefined();
    expect(groupedClusterTargets(grouping, brain, 100)).toEqual(first);
    const wider = groupedClusterTargets(grouping, brain, 200);
    expect(wider.version).not.toBe(first.version);
    expect(wider.targets.get("a1")!.x).toBeCloseTo(first.targets.get("a1")!.x * 2, 6);
  });
});

describe("an ordered Timeline's steps lay out left to right (ticket 128)", () => {
  /** Twelve notes over four `created` values and two communities, plus one with no `created`. */
  const datedGraph = (): Brain => {
    const brain = createGraphologyBrain();
    for (let i = 0; i < 12; i += 1) {
      const id = `n${i}`;
      brain.mutate.addNode(id, { id, label: id, type: "note", active: true, properties: { created: 1 + (i % 4), community: i % 2 } });
    }
    brain.mutate.addNode("undated", { id: "undated", label: "undated", type: "note", active: true, properties: { community: 0 } });
    return brain;
  };
  const stepOf = (id: string) => (id === "undated" ? 4 : Number(id.slice(1)) % 4);
  const meanXByStep = (positions: ReadonlyMap<string, { x: number }>) => {
    const sums = [0, 0, 0, 0, 0];
    const counts = [0, 0, 0, 0, 0];
    for (const [id, position] of positions) {
      sums[stepOf(id)]! += position.x;
      counts[stepOf(id)]! += 1;
    }
    return sums.map((sum, k) => sum / counts[k]!);
  };
  const increasing = (values: number[]) => values.every((value, k) => k === 0 || values[k - 1]! < value);

  it("packs the steps in step order, \"no value\" last, for Force's anchors and Cluster's targets, and a hide moves neither", () => {
    const brain = datedGraph();
    setLiveGrouping({ keys: [{ kind: "order", field: "created" }, community] });
    const arrange = currentArrangeLayout(brain, queries())!;
    expect(arrange.topOrder).toEqual(["order:created=1", "order:created=2", "order:created=3", "order:created=4", "order:created=none"]);
    const anchors = arrange.anchorsFor(100);
    expect(increasing(meanXByStep(anchors))).toBe(true);
    for (const anchor of anchors.values()) expect(anchor.z).toBe(0);

    const cluster = groupedClusterTargets(currentClusterGrouping(brain, queries())!, brain, 100).targets;
    expect(increasing(meanXByStep(cluster))).toBe(true);

    // Standing on step 2 hides the later steps' nodes: packing reads them all the same.
    for (let i = 0; i < 12; i += 1) if (i % 4 >= 2) brain.graph.setNodeAttribute(`n${i}`, "active", false);
    expect(currentArrangeLayout(brain, queries())!.anchorsFor(100)).toEqual(anchors);
    expect(groupedClusterTargets(currentClusterGrouping(brain, queries())!, brain, 100).targets).toEqual(cluster);
  });

  it("packs as before when the first key is not an order", () => {
    setLiveGrouping({ keys: [community, { kind: "order", field: "created" }] });
    expect(currentArrangeLayout(datedGraph(), queries())!.topOrder).toBeUndefined();
  });
});

describe("the group cohesion knob (#116)", () => {
  it("is a multiplier on the pull: the presets' own at the default, never nothing", () => {
    expect(cohesionScale(DEFAULT_GROUP_COHESION)).toBe(1);
    expect(cohesionScale(0)).toBeCloseTo(0.2);
    expect(cohesionScale(1)).toBeCloseTo(1.8);
    expect(cohesionScale(5)).toBeCloseTo(1.8);
    expect(cohesionScale(Number.NaN)).toBe(1);
  });

  const specs: ForceSpec[] = [
    { id: "x", type: FORCE_TYPES.X, enabled: true, params: { strength: 0.25 } },
    { id: "y", type: FORCE_TYPES.Y, enabled: true, params: { strength: 0.25 } },
    { id: "z", type: FORCE_TYPES.Z, enabled: true, params: { strength: 0.25 } },
  ];
  const strengths = (contribution: ReturnType<typeof clusterCohesionContribution>) =>
    Object.fromEntries(
      (contribution?.patches ?? []).map((patch) => [patch.id, (patch.params as { strength: number }).strength]),
    );

  it("leaves Cluster as tuned at the default with no Grouping", () => {
    expect(clusterCohesionContribution({ specs, scale: 1, grouped: false, dimensionality: 3 })).toBeNull();
  });

  it("scales Cluster's x, y and z pull", () => {
    const tight = strengths(clusterCohesionContribution({ specs, scale: 1.8, grouped: false, dimensionality: 3 }));
    expect(tight.x).toBeCloseTo(0.45);
    expect(tight.y).toBeCloseTo(0.45);
    expect(tight.z).toBeCloseTo(0.45);
  });

  it("with a Grouping, pulls z softly so the Groups spread on a plane, and leaves z to the plane in 2D", () => {
    const grouped = strengths(clusterCohesionContribution({ specs, scale: 1, grouped: true, dimensionality: 3 }));
    expect(grouped.x).toBeCloseTo(0.25);
    expect(grouped.z).toBeCloseTo(0.25 * CLUSTER_GROUPED_Z_SHARE);
    const flat = strengths(clusterCohesionContribution({ specs, scale: 1, grouped: true, dimensionality: 2 }));
    expect(flat.z).toBeUndefined();
  });
});
