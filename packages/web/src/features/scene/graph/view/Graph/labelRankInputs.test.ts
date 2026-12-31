import { beforeEach, describe, expect, it } from "vitest";

import {
  createLabelDepthSource,
  MAX_PINNED_PER_SOURCE,
  nodeDegree,
  nodeRoleLevel,
  pinnedLabelNodeIds,
  type LabelDepthDeps,
} from "./labelRankInputs";

import {
  createGraphologyBrain,
  type BrainLinkAttributes,
  type BrainNodeAttributes,
} from "@/entities/brain/model/graphologyBrain";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { pathThrough } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { EMPTY_FOLD_PLAN, type FoldPlan } from "@/features/scene/derivation/fold/foldPlan";
import { publishFoldPlan } from "@/features/scene/derivation/fold/foldPlanStore";
import type { TreeFrameLayout } from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import { useHostShownStore } from "@/shared/store/hostShownStore";
import { useLabelStore } from "@/shared/store/labelStore";
import type { GraphProjection } from "@/shared/types/graphData";

type Brain = ReturnType<typeof createGraphologyBrain>;

/** a - b - c - x, plus a lone node. */
const chain = (): Brain => {
  const brain = createGraphologyBrain();
  for (const id of ["a", "b", "c", "x", "lone"]) brain.mutate.addNode(id, { id, label: id, type: "Part", active: true });
  for (const [s, t] of [["a", "b"], ["b", "c"], ["c", "x"]] as const) {
    brain.mutate.addEdge(`${s}-${t}`, s, t, { id: `${s}-${t}`, source: s, target: t, type: "contact", active: true });
  }
  return brain;
};

const pathQuery = (overrides: Partial<NamedQuery> = {}): NamedQuery =>
  ({
    id: "path:1",
    handle: "path_1",
    label: "Path",
    origin: "user",
    action: "highlight",
    target: "both",
    enabled: true,
    labelsEnabled: true,
    producer: { kind: "pipeline", source: pathThrough([["a"], ["c"]]), effectors: [] },
    ...overrides,
  }) as NamedQuery;

/** A content query that labels every node: what `label all` makes. */
const labelAll: NamedQuery = {
  id: "q:label-all",
  handle: "label_all",
  label: "label all",
  origin: "user",
  action: "label",
  enabled: true,
  producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
} as NamedQuery;

const sorted = (ids: Iterable<string>) => [...ids].sort();

describe("pinnedLabelNodeIds", () => {
  beforeEach(() => {
    useHoverStore.getState().clearHovered();
    useSelectionStore.getState().clear("all");
    useSelectionStore.getState().setInspectedNodeId(null);
    useSelectionStore.getState().clearDragNodes();
    useLabelStore.getState().setShowLabels(true);
    useLabelStore.getState().setShowEdgeLabelsOnHover(false);
  });

  it("pins nothing while nothing is hovered, selected or on a path", () => {
    expect(pinnedLabelNodeIds(chain(), [labelAll]).size).toBe(0);
  });

  it("pins the hovered node and the selection", () => {
    useHoverStore.getState().setHoveredNode("x");
    useSelectionStore.getState().applyNodes(new Set(["b"]));
    expect(sorted(pinnedLabelNodeIds(chain(), []))).toEqual(["b", "x"]);
  });

  it("ranks a selection too large to pin (a selected Group) instead of pinning it, and still pins the hover", () => {
    const brain = chain();
    const many = Array.from({ length: MAX_PINNED_PER_SOURCE + 1 }, (_, i) => `n${i}`);
    for (const id of many) brain.mutate.addNode(id, { id, label: id, type: "Part", active: true });
    useSelectionStore.getState().applyNodes(new Set(many));
    useHoverStore.getState().setHoveredNode("x");
    expect(sorted(pinnedLabelNodeIds(brain, []))).toEqual(["x"]);
  });

  it("pins a path Query's route while its labels are on", () => {
    expect(sorted(pinnedLabelNodeIds(chain(), [pathQuery()]))).toEqual(["a", "b", "c"]);
  });

  it("leaves a path Query's route to the budget once T turns its labels off, or it is switched off", () => {
    expect(pinnedLabelNodeIds(chain(), [pathQuery({ labelsEnabled: false })]).size).toBe(0);
    expect(pinnedLabelNodeIds(chain(), [pathQuery({ enabled: false })]).size).toBe(0);
  });

  it("never pins a folded Group's hub label, so the budget keeps it off Group names and other hubs (scene-ux 091)", () => {
    const brain = chain();
    const hubs = new Map(
      ["a", "b"].map((hub) => [hub, { hub, groupId: `g:${hub}`, label: hub, rung: 1, members: [hub, "x"] }] as const),
    );
    publishFoldPlan(brain, { ...EMPTY_FOLD_PLAN, hubs } as FoldPlan);
    useHoverStore.getState().setHoveredNode("x");
    // Two hubs ask for labels, well under the pin limit, and neither is pinned; the hover still is.
    expect(sorted(pinnedLabelNodeIds(brain, []))).toEqual(["x"]);
    publishFoldPlan(brain, EMPTY_FOLD_PLAN);
  });

  it("pins the names of one note's links while the pane shows 15 notes or fewer, and ranks them above that", () => {
    const pinnedWith = (links: number) => {
      const brain = createGraphologyBrain();
      const ids = Array.from({ length: links }, (_, i) => `link${i}`);
      for (const id of ["subject", ...ids]) brain.mutate.addNode(id, { id, label: id, type: "Note", active: true });
      useHostShownStore.setState({ nodeIds: ["subject"], subject: "subject" });
      const pinned = pinnedLabelNodeIds(brain, []);
      useHostShownStore.setState({ nodeIds: [], subject: null });
      return pinned.size;
    };
    expect(pinnedWith(14)).toBe(15);
    expect(pinnedWith(15)).toBe(1);
  });

  it("pins the numbered names of an Ask answer's list while it is on", () => {
    const ranked = {
      ...labelAll,
      id: "query:effect:names",
      params: { ranked: true },
      producer: { kind: "pipeline", source: { kind: "byId", ids: ["c", "a"] }, effectors: [] },
    } as NamedQuery;
    expect(sorted(pinnedLabelNodeIds(chain(), [ranked]))).toEqual(["a", "c"]);
    expect(pinnedLabelNodeIds(chain(), [{ ...ranked, enabled: false }]).size).toBe(0);
  });

  it("never pins what a content query labels", () => {
    expect(pinnedLabelNodeIds(chain(), [labelAll, { ...labelAll, id: "q:lookup", labelsEnabled: true }]).size).toBe(0);
  });
});

describe("nodeDegree and a hub (ticket semantra/supernodes/045)", () => {
  it("counts the members a folded Group's hub holds as well as its links, so the biggest Groups are named first", () => {
    const brain = createGraphologyBrain();
    for (const id of ["hub", "other", "m1"]) brain.mutate.addNode(id, { id, label: id, active: true });
    brain.mutate.addEdge("e1", "hub", "other", { id: "e1", source: "hub", target: "other", type: "t", active: true });
    brain.mutate.addEdge("e2", "other", "m1", { id: "e2", source: "other", target: "m1", type: "t", active: true });
    const before = nodeDegree(brain, "hub");
    brain.mutate.updateNodeAttribute("hub", "foldMemberCount", 40);
    expect(nodeDegree(brain, "hub")).toBe(before + 40);
    // A node that holds nothing ranks by its links alone.
    expect(nodeDegree(brain, "other")).toBe(2);
  });
});

describe("nodeDegree", () => {
  it("counts a node's links, and 0 for a node the brain no longer holds", () => {
    const brain = chain();
    expect(nodeDegree(brain, "b")).toBe(2);
    expect(nodeDegree(brain, "x")).toBe(1);
    expect(nodeDegree(brain, "lone")).toBe(0);
    expect(nodeDegree(brain, "gone")).toBe(0);
  });

  it("reads the active link count the Scene keeps, when it keeps one", () => {
    const brain = chain();
    brain.graph.setNodeAttribute("b", "edgeCount", 1);
    expect(nodeDegree(brain, "b")).toBe(1);
  });
});

describe("createLabelDepthSource", () => {
  type SceneProjection = GraphProjection<BrainNodeAttributes, BrainLinkAttributes>;
  const node = (id: string, path: string) => ({ id, label: id.split("/").at(-1), properties: { path } });
  const projection = (): SceneProjection =>
    ({
      nodes: [node("src/main.ts", "src/main.ts"), node("src/lib/util.ts", "src/lib/util.ts"), node("README.md", "README.md")],
      links: [],
      structureVersion: 1,
      topologyVersion: 1,
    }) as unknown as SceneProjection;

  const deps = (overrides: Partial<LabelDepthDeps> = {}): LabelDepthDeps => ({
    treeLayout: () => null,
    declared: () => ({ key: "", config: { pathField: "path" } }),
    ...overrides,
  });

  it("reads depth from the Hierarchy the Scene declares: shallower folders give shallower files", () => {
    const depths = createLabelDepthSource(deps())(projection(), chain());
    expect(depths?.get("README.md")).toBe(1);
    expect(depths?.get("src/main.ts")).toBe(2);
    expect(depths?.get("src/lib/util.ts")).toBe(3);
  });

  it("gives no depths when the Scene declares no Hierarchy", () => {
    expect(createLabelDepthSource(deps({ declared: () => ({ key: "", config: {} }) }))(projection(), chain())).toBeNull();
  });

  it("uses Tree mode's own tree while the layout draws one", () => {
    const depthOf = new Map([["README.md", 9]]);
    const tree = { hierarchy: { depthOf } } as unknown as TreeFrameLayout;
    expect(createLabelDepthSource(deps({ treeLayout: () => tree }))(projection(), chain())).toBe(depthOf);
  });

  it("derives the Hierarchy once per topology, and again when it or the declaration changes", () => {
    const source = createLabelDepthSource(deps());
    const brain = chain();
    const scene = projection();
    const first = source(scene, brain);
    expect(source(scene, brain)).toBe(first);
    scene.topologyVersion += 1;
    expect(source(scene, brain)).not.toBe(first);
  });
});

describe("nodeRoleLevel (semantra/obsidian-demo/149)", () => {
  it("reads each node's role as a level, Hub 5 down to Unlinked 1", () => {
    const brain = chain();
    // b, c and x score highest of the five: three Hubs; a only links out; lone has no link.
    expect(["b", "c", "x", "a", "lone"].map((id) => nodeRoleLevel(brain, id))).toEqual([5, 5, 5, 2, 1]);
  });

  it("gives no level to a node the brain does not hold, nor to a folded Group's hub", () => {
    const brain = chain();
    expect(nodeRoleLevel(brain, "gone")).toBeNull();
    brain.mutate.updateNodeAttribute("a", "foldMemberCount", 12);
    expect(nodeRoleLevel(brain, "a")).toBeNull();
  });
});
