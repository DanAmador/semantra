import { beforeEach, describe, expect, it } from "vitest";

import {
  arrangeLayoutFor,
  clusterKeysFor,
  currentArrangeLayout,
  ensureTreeArrangeGrouping,
  selectArrangeLineKey,
  sceneHierarchyConfig,
  treeArrangeSpecFor,
  treeHierarchyConfigFor,
} from "./arrangeLayout";
import { deriveHierarchy } from "./deriveHierarchy";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import {
  setGroupingFlag,
  setLiveGrouping,
  groupingFlagHolders,
  groupingQueries,
} from "@/entities/query/command/groupingCommands";
import { groupingSpecKey, type GroupingSpec } from "@/entities/query/model/grouping";
import { LIVE_GROUPING_ID } from "@/entities/query/model/groupingIds";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";

type Brain = ReturnType<typeof createGraphologyBrain>;

const addNode = (brain: Brain, id: string, properties: Record<string, unknown>, label = id) =>
  brain.mutate.addNode(id, { id, label, type: "code", active: true, properties });

const addEdge = (brain: Brain, source: string, target: string, type = "calls") =>
  brain.mutate.addEdge(`${source}->${target}`, source, target, { id: `${source}->${target}`, source, target, type, active: true });

/**
 * Fourteen code nodes in two folders, `src/app` and `src/lib`, and two communities that cut
 * across them (Alpha and Beta, at least 3 in each folder), plus one containment link.
 */
const codeGraph = (): Brain => {
  const brain = createGraphologyBrain();
  const place = (id: string, folderName: string, communityId: number, name: string) =>
    addNode(brain, id, { source_file: `src/${folderName}/${id}.ts`, community: communityId, community_name: name });
  for (const id of ["a1", "a2", "a3", "a4"]) place(id, "app", 1, "Alpha");
  for (const id of ["b1", "b2", "b3"]) place(id, "app", 2, "Beta");
  for (const id of ["c1", "c2", "c3"]) place(id, "lib", 1, "Alpha");
  for (const id of ["d1", "d2", "d3", "d4"]) place(id, "lib", 2, "Beta");
  addEdge(brain, "a1", "a2", "contains");
  addEdge(brain, "a2", "c1");
  addEdge(brain, "b1", "d1");
  return brain;
};

const folder = { kind: "folder" } as const;
const community = { kind: "field", field: "community" } as const;
const contains = { kind: "relation", relation: "contains" } as const;
const louvain = { kind: "algorithm", algorithm: "louvain" } as const;

const queries = () => useNamedQueryStore.getState().queries;
const nodeIds = (brain: Brain) => {
  const ids: Array<{ id: string }> = [];
  brain.graph.forEachNode((id) => ids.push({ id }));
  return ids;
};
const arrangeOf = (brain: Brain) => getActiveGroupings(brain, queries()).arrange!;
const specKey = (spec: GroupingSpec) => groupingSpecKey(spec);

beforeEach(() => useNamedQueryStore.getState().clear());

describe("arrangeLayoutFor: Tree mode's hierarchy from the Arrange Grouping's keys (#124)", () => {
  it("folder: the path config", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder] });
    expect(arrangeLayoutFor(arrangeOf(brain), "source_file").hierarchyConfig).toEqual({ pathField: "source_file" });
  });

  it("a containment relation: containment", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [contains] });
    expect(arrangeLayoutFor(arrangeOf(brain), "source_file").hierarchyConfig).toEqual({
      containmentRelations: ["contains"],
    });
  });

  it("a category: one anchor per Group, holding its members", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [community] });
    const arrange = arrangeOf(brain);
    const { hierarchyConfig } = arrangeLayoutFor(arrange, "source_file");
    expect(hierarchyConfig.groupPaths).toBe(arrange.membership);
    const hierarchy = deriveHierarchy(nodeIds(brain), [], hierarchyConfig);
    const parentLabel = (id: string) => hierarchy.anchors.get(hierarchy.parentOf.get(id)!)?.label;
    expect(parentLabel("a1")).toBe("Alpha");
    expect(parentLabel("c1")).toBe("Alpha");
    expect(parentLabel("b1")).toBe("Beta");
  });

  it("nesting with then: nested anchors, the inner Group under the outer one", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder, community] });
    const { hierarchyConfig } = arrangeLayoutFor(arrangeOf(brain), "source_file");
    const hierarchy = deriveHierarchy(nodeIds(brain), [], hierarchyConfig);
    const chain = (id: string) => {
      const labels: string[] = [];
      let current = hierarchy.parentOf.get(id);
      while (current && current !== hierarchy.rootId) {
        labels.unshift(hierarchy.anchors.get(current)?.label ?? current);
        current = hierarchy.parentOf.get(current);
      }
      return labels;
    };
    expect(chain("d1")).toEqual(["src", "lib", "Beta"]);
  });

  it("louvain: category anchors too", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [louvain] });
    expect(arrangeLayoutFor(arrangeOf(brain), null).hierarchyConfig.groupPaths).toBeDefined();
  });

  it("names the line and spec it came from, so a switch rebuilds the tree", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder] });
    const byFolder = arrangeLayoutFor(arrangeOf(brain), "source_file");
    setLiveGrouping({ keys: [community] });
    const byCommunity = arrangeLayoutFor(arrangeOf(brain), "source_file");
    expect(byFolder.key).not.toBe(byCommunity.key);
  });

  it("carries the Grouping's membership, each node's Groups outermost first", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [community] });
    const arrange = arrangeOf(brain);
    const { membership } = arrangeLayoutFor(arrange, "source_file");
    expect(membership).toBe(arrange.membership);
    expect(membership.get("a1")).toEqual(membership.get("c1"));
    expect(membership.get("a1")).not.toEqual(membership.get("b1"));
    expect(membership.has("nope")).toBe(false);
  });

  it("gives Real places each node's innermost Group, which a nested Grouping sets apart", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [folder, community] });
    const { innerGroupOf } = arrangeLayoutFor(arrangeOf(brain), "source_file");
    const arrange = arrangeOf(brain);
    for (const id of ["a1", "b1", "c1"]) {
      expect(innerGroupOf(id), id).toBe(arrange.membership.get(id)?.at(-1));
      expect(innerGroupOf(id), id).not.toBe(arrange.membership.get(id)?.[0]);
    }
    expect(innerGroupOf("nope")).toBeNull();
  });
});

describe("selectArrangeLineKey: what the simulation re-applies its forces on", () => {
  it("changes when the live Group by changes, and is empty with none", () => {
    expect(selectArrangeLineKey(queries())).toBe("");
    const byFolder = setLiveGrouping({ keys: [folder] });
    const first = selectArrangeLineKey(queries());
    expect(first).toContain(byFolder.id);
    setLiveGrouping({ keys: [community] });
    expect(selectArrangeLineKey(queries())).not.toBe(first);
  });
});

describe("currentArrangeLayout", () => {
  it("is null with nothing arranging, and follows the line holding Arrange", () => {
    const brain = codeGraph();
    expect(currentArrangeLayout(brain, queries())).toBeNull();
    setLiveGrouping({ keys: [folder] });
    expect(currentArrangeLayout(brain, queries())?.hierarchyConfig).toEqual({ pathField: "source_file" });
  });
});

describe("Tree mode's hierarchy with nothing arranging, from the Blueprint (#119)", () => {
  it("reads the path field, the containment relations and communities of Graphify-shaped data", () => {
    expect(sceneHierarchyConfig(codeGraph())).toEqual({
      pathField: "source_file",
      containmentRelations: ["contains"],
      categoryField: "community",
    });
  });

  it("reads containment alone when there are no paths, and nothing from bare data", () => {
    const cad = createGraphologyBrain();
    for (const id of ["g", "p1", "p2"]) addNode(cad, id, {});
    addEdge(cad, "g", "p1", "contains");
    addEdge(cad, "g", "p2", "contains");
    expect(sceneHierarchyConfig(cad)).toEqual({ containmentRelations: ["contains"] });

    const bare = createGraphologyBrain();
    for (const id of ["p", "q"]) addNode(bare, id, { community: 1 });
    addEdge(bare, "p", "q");
    expect(sceneHierarchyConfig(bare)).toEqual({});
  });
});

describe("treeHierarchyConfigFor: the one choice Tree's targets and seeds read", () => {
  it("is the Arrange Grouping's config when one arranges, else the Scene's", () => {
    const brain = codeGraph();
    expect(treeHierarchyConfigFor(null, brain)).toEqual(sceneHierarchyConfig(brain));
    setLiveGrouping({ keys: [community] });
    const arrange = currentArrangeLayout(brain, queries());
    expect(treeHierarchyConfigFor(arrange, brain)).toBe(arrange!.hierarchyConfig);
  });
});

describe("clusterKeysFor: what the Cluster preset sorts nodes by with no Grouping (#119)", () => {
  it("with nothing arranging, sorts by the default category: the field the vocabulary offers first", () => {
    // Every node is `code` (one value, no category), so community is the first category field.
    const keys = clusterKeysFor(codeGraph());
    expect(keys.key).toBe("category:community");
    expect(keys.keyOf("a1")).toBe(keys.keyOf("c1"));
    expect(keys.keyOf("a1")).not.toBe(keys.keyOf("b1"));
    expect(keys.keyOf("nope")).toBeNull();
  });

  it("falls back to each node's kind when there is no category field", () => {
    const bare = createGraphologyBrain();
    // Three kinds on three nodes: too many values to be a category.
    for (const [id, type] of [["x", "Person"], ["y", "City"], ["z", "Book"]] as const) {
      bare.mutate.addNode(id, { id, label: id, type, active: true, properties: {} });
    }
    const keys = clusterKeysFor(bare);
    expect(keys.key).toBe("category:kind");
    expect(["x", "y", "z"].map(keys.keyOf)).toEqual(["Person", "City", "Book"]);
  });

  it("keeps an id-like category per Dataset: community 1 of one import is not community 1 of another", () => {
    const brain = createGraphologyBrain();
    for (const [id, dataset] of [["a", "one"], ["b", "one"], ["c", "two"], ["d", "two"], ["e", "one"]] as const) {
      brain.mutate.addNode(id, {
        id,
        label: id,
        type: "code",
        active: true,
        properties: { sourceId: dataset, community: id === "e" ? 2 : 1 },
      });
    }
    const keys = clusterKeysFor(brain);
    expect(keys.keyOf("a")).toBe(keys.keyOf("b"));
    expect(keys.keyOf("a")).not.toBe(keys.keyOf("c"));
    expect(keys.keyOf("c")).toBe(keys.keyOf("d"));
  });
});

describe("entering Tree mode with nothing arranging (#105, #124)", () => {
  it("picks a containment relation before assembly, community and louvain, when there is no folder", () => {
    const cad = createGraphologyBrain();
    for (let i = 0; i < 10; i += 1) addNode(cad, `p${i}`, { assembly: `A${i % 2}`, community: i % 3 });
    addEdge(cad, "p0", "p1", "contains");
    expect(specKey(treeArrangeSpecFor(cad)!)).toBe(specKey({ keys: [contains] }));

    const assembled = createGraphologyBrain();
    for (let i = 0; i < 10; i += 1) addNode(assembled, `p${i}`, { assembly: `A${i % 2}`, community: i % 3 });
    expect(specKey(treeArrangeSpecFor(assembled)!)).toBe(
      specKey({ keys: [{ kind: "field", field: "assembly" }] }),
    );
  });

  it("picks folder when a path field exists, else community, else louvain", () => {
    expect(specKey(treeArrangeSpecFor(codeGraph())!)).toBe(specKey({ keys: [folder] }));

    const noPaths = createGraphologyBrain();
    for (let i = 0; i < 10; i += 1) addNode(noPaths, `n${i}`, { community: i % 2 });
    expect(specKey(treeArrangeSpecFor(noPaths)!)).toBe(specKey({ keys: [community] }));

    const bare = createGraphologyBrain();
    for (const id of ["p", "q", "r"]) addNode(bare, id, {});
    expect(specKey(treeArrangeSpecFor(bare)!)).toBe(specKey({ keys: [louvain] }));

    expect(treeArrangeSpecFor(createGraphologyBrain())).toBeNull();
  });

  it("creates the Grouping with the engine's create command: it arranges and outlines", () => {
    const brain = codeGraph();
    const line = ensureTreeArrangeGrouping(brain);
    expect(line).not.toBeNull();
    expect(groupingFlagHolders().arrange?.id).toBe(line!.id);
    expect(groupingFlagHolders().outline?.id).toBe(line!.id);
    expect(specKey(line!.producer)).toBe(specKey({ keys: [folder] }));
  });

  // Final review F19: an outline-only Scene keeps its key; Tree only switches Arrange on.
  it("switches Arrange on for a live Group by that is on but not arranging, keeping its key and Outline", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [community] });
    setGroupingFlag(LIVE_GROUPING_ID, "arrange", false);
    setGroupingFlag(LIVE_GROUPING_ID, "outline", false);
    const line = ensureTreeArrangeGrouping(brain);
    expect(line?.id).toBe(LIVE_GROUPING_ID);
    expect(specKey(line!.producer)).toBe(specKey({ keys: [community] }));
    expect(line!.producer).toMatchObject({ arrange: true, outline: false });
  });

  it("sets the engine's key when the live Group by is off", () => {
    const brain = codeGraph();
    setLiveGrouping({ keys: [community] });
    setGroupingFlag(LIVE_GROUPING_ID, "arrange", false);
    useNamedQueryStore.getState().setEnabled(LIVE_GROUPING_ID, false);
    const line = ensureTreeArrangeGrouping(brain);
    expect(specKey(line!.producer)).toBe(specKey({ keys: [folder] }));
    expect(line!.producer).toMatchObject({ arrange: true, outline: true });
  });

  it("adds nothing when a Grouping already arranges, or the scene is empty", () => {
    const brain = codeGraph();
    const existing = setLiveGrouping({ keys: [community] });
    expect(ensureTreeArrangeGrouping(brain)).toBeNull();
    expect(groupingQueries(queries()).map((q) => q.id)).toEqual([existing.id]);

    useNamedQueryStore.getState().clear();
    expect(ensureTreeArrangeGrouping(createGraphologyBrain())).toBeNull();
    expect(groupingQueries(queries())).toHaveLength(0);
  });
});
