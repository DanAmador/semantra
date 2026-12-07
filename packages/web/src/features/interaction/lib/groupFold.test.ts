// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: vi.fn() }));

import { layerFoldOf, communityFoldOf } from "./communityFold";
import { clickCollects, collapseAll, collapseGroup, expandGroup, expandHub, expandOneLayer } from "./groupFold";

import { createGraphologyBrain, type GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { __resetQueryHistoryForTest, undo } from "@/features/interaction/state/queryHistoryStore";
import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";
import { foldPlan } from "@/features/scene/derivation/fold/foldPlan";
import { foldSourceOf } from "@/features/scene/derivation/fold/foldSource";
import { foldHierarchyOf } from "@/features/scene/derivation/fold/foldSync";
import { clearPipelineCache } from "@/features/scene/derivation/pipelineResolvers";

/**
 * Collapse and Expand by key, hub and territory (ticket semantra/supernodes/046). The same ring as
 * `communityFold.test.ts`: 24 triangles, each linked to the next by one link, so Louvain has two
 * levels, the 24 triangles (rung 1) and 12 pairs of them (rung 2, what the Scene draws).
 */

const ring = (): GraphologyBrain => {
  clearPipelineCache();
  const brain = createGraphologyBrain();
  const triangles = Array.from({ length: 24 }, (_unused, c) => [0, 1, 2].map((n) => `n${c}_${n}`));
  for (const id of triangles.flat()) brain.mutate.addNode(id, { id, label: id, type: "Func", active: true, sourceId: "t", properties: {} });
  let at = 0;
  const link = (a: string, b: string) => {
    brain.mutate.addEdge(`e${at}`, a, b, { id: `e${at}`, source: a, target: b, type: "calls", active: true, sourceId: "t" });
    at += 1;
  };
  for (const members of triangles) {
    for (let i = 0; i < members.length; i += 1) for (let j = i + 1; j < members.length; j += 1) link(members[i]!, members[j]!);
  }
  triangles.forEach((members, c) => link(members[0]!, triangles[(c + 1) % triangles.length]![2]!));
  return brain;
};

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const queries = () => useNamedQueryStore.getState().queries;
const live = () => liveGroupingLine(queries())!;
const foldValue = () => live().producer.fold;
const COMMUNITIES = [{ kind: "algorithm", algorithm: "louvain" }] as const;

let brain: GraphologyBrain;

/** The Groups of the top rung (the ones the Scene draws, whose ids a territory and a legend row carry). */
const topGroups = () => {
  const { keys, scope } = live().producer;
  const { hierarchy } = foldHierarchyOf(brain, { keys, ...(scope ? { scope } : {}) }, queries());
  return [...hierarchy.groups.values()].filter((group) => group.rung === hierarchy.rungs);
};

/** What the derivation writes on a hub, set by hand: the sync is the derivation's, not this file's. */
const markHub = (nodeId: string, groupId: string, rung: number) =>
  brain.updateEachNode((id, attrs) => (id === nodeId ? { ...attrs, foldGroupId: groupId, foldRung: rung, foldMemberCount: 6 } : attrs), {
    attributes: ["foldGroupId", "foldRung", "foldMemberCount"],
  });

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  brain = ring();
  useGraphStore.setState({ brain });
});
afterEach(async () => {
  useNamedQueryStore.getState().clear();
  await settle();
  __resetQueryHistoryForTest();
});

describe("layerFoldOf", () => {
  it("reads the live line's layers like communityFoldOf, and does not need Communities alone", () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    expect(layerFoldOf(brain, queries())).toEqual(communityFoldOf(brain, queries()));
    expect(layerFoldOf(brain, queries())).toEqual({ lineId: live().id, layer: 0, rungs: 2 });
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }, { kind: "folder" }] });
    expect(communityFoldOf(brain, queries())).toBeNull();
  });

  it("is null with no Grouping, and while it is switched off", () => {
    expect(layerFoldOf(brain, queries())).toBeNull();
    const line = setLiveGrouping({ keys: [...COMMUNITIES] });
    useNamedQueryStore.getState().setEnabled(line.id, false);
    expect(layerFoldOf(brain, queries())).toBeNull();
  });
});

describe("C and X: collapseAll and expandOneLayer", () => {
  it("do nothing, and say so, with no Grouping", () => {
    expect(collapseAll()).toBe(false);
    expect(expandOneLayer()).toBe(false);
    expect(queries()).toHaveLength(0);
  });

  it("collapse one layer a press up to the top, and expand one layer a press back to every node", async () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    expect(expandOneLayer()).toBe(false);
    expect(collapseAll()).toBe(true);
    expect(foldValue()).toEqual({ layer: 1 });
    expect(collapseAll()).toBe(true);
    expect(foldValue()).toEqual({ layer: 2 });
    expect(collapseAll()).toBe(false);
    expect(foldValue()).toEqual({ layer: 2 });
    expect(expandOneLayer()).toBe(true);
    expect(foldValue()).toEqual({ layer: 1 });
    expect(expandOneLayer()).toBe(true);
    expect(foldValue()).toBeUndefined();
    expect(expandOneLayer()).toBe(false);
  });

  it("a press starts over: a Group folded by itself is not kept by the next layer", () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    const [group] = topGroups();
    expect(collapseGroup(live().id, group!.id)).toEqual(expect.any(String));
    collapseAll();
    expect(foldValue()).toEqual({ layer: 1 });
  });

  it("each press is one undo step: Cmd+Z steps back one layer, not the lot", async () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    await settle();
    collapseAll();
    await settle();
    collapseAll();
    await settle();
    expect(foldValue()).toEqual({ layer: 2 });
    await undo();
    expect(foldValue()).toEqual({ layer: 1 });
    await undo();
    expect(foldValue()).toBeUndefined();
    // The Grouping itself is still there: undo stepped back the folds, not the Group by.
    expect(liveGroupingLine(queries())).not.toBeNull();
  });
});

describe("expandHub: a click on a hub", () => {
  it("opens that Group alone when the layer folded it", async () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    collapseAll();
    collapseAll();
    const [group] = topGroups();
    markHub(group!.members[0]!, group!.id, 2);
    expect(expandHub(brain, group!.members[0]!)).toBe(true);
    expect(foldValue()).toEqual({ layer: 2, open: [group!.id] });
  });

  it("lifts the fold of a Group shut by itself, leaving the layer at 0 with no fold at all", () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    const [group] = topGroups();
    collapseGroup(live().id, group!.id);
    expect(foldValue()).toEqual({ layer: 0, shut: [group!.id] });
    markHub(group!.members[0]!, group!.id, 2);
    expect(expandHub(brain, group!.members[0]!)).toBe(true);
    expect(foldValue()).toBeUndefined();
  });

  it("answers for a member hidden behind the hub as the hub", () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    collapseAll();
    collapseAll();
    const [group] = topGroups();
    const [hub, hidden] = group!.members;
    markHub(hub!, group!.id, 2);
    brain.updateEachNode((id, attrs) => (id === hidden ? { ...attrs, foldedInto: hub } : attrs), { attributes: ["foldedInto"] });
    expect(expandHub(brain, hidden!)).toBe(true);
    expect(foldValue()).toEqual({ layer: 2, open: [group!.id] });
  });

  it("leaves a node that is no hub, an unknown node and a Scene with no Grouping alone", () => {
    expect(expandHub(brain, "n0_0")).toBe(false);
    setLiveGrouping({ keys: [...COMMUNITIES] });
    collapseAll();
    expect(expandHub(brain, "n0_0")).toBe(false);
    expect(expandHub(brain, "nobody")).toBe(false);
    expect(foldValue()).toEqual({ layer: 1 });
  });
});

describe("collapseGroup: a double click on a territory's name or a legend row", () => {
  it("folds that Group by itself, once", () => {
    const line = setLiveGrouping({ keys: [...COMMUNITIES] });
    const [group] = topGroups();
    expect(collapseGroup(line.id, group!.id)).toEqual(expect.any(String));
    expect(foldValue()).toEqual({ layer: 0, shut: [group!.id] });
    expect(collapseGroup(line.id, group!.id)).toBeNull();
  });

  it("does not fold a Group the layer folds already, an id the line does not hold, or another line's", () => {
    const line = setLiveGrouping({ keys: [...COMMUNITIES] });
    const [group] = topGroups();
    expect(collapseGroup(line.id, "not-a-group")).toBeNull();
    expect(collapseGroup("another-line", group!.id)).toBeNull();
    collapseAll();
    collapseAll();
    expect(collapseGroup(line.id, group!.id)).toBeNull();
    expect(foldValue()).toEqual({ layer: 2 });
  });

  // Review fix (nit 4): the click that shuts a Group frames the hub it folds into, not the members.
  it("answers with the hub the Group folds into, the one the fold plan picks", () => {
    const line = setLiveGrouping({ keys: [...COMMUNITIES] });
    const [group] = topGroups();
    const hub = collapseGroup(line.id, group!.id);
    expect(group!.members).toContain(hub);
    const { keys, scope } = live().producer;
    const { hierarchy } = foldHierarchyOf(brain, { keys, ...(scope ? { scope } : {}) }, queries());
    const plan = foldPlan(foldSourceOf(brain), hierarchy, foldValue());
    expect(plan.hubs.get(hub!)?.groupId).toBe(group!.id);
  });

  it("is one undo step", async () => {
    const line = setLiveGrouping({ keys: [...COMMUNITIES] });
    await settle();
    const [group] = topGroups();
    collapseGroup(line.id, group!.id);
    await settle();
    expect(foldValue()).toEqual({ layer: 0, shut: [group!.id] });
    await undo();
    expect(foldValue()).toBeUndefined();
  });
});

// Review fix (should-fix 3): a fold with `open` or `shut` entries is one more step, so C and X and the
// stepper do not go dead at the ends of the layers.
describe("a Group opened or shut on its own is one more step", () => {
  it("layerFoldOf counts them", () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    const [group] = topGroups();
    expect(layerFoldOf(brain, queries())!.own).toBeUndefined();
    collapseGroup(live().id, group!.id);
    expect(layerFoldOf(brain, queries())).toEqual({ lineId: live().id, layer: 0, rungs: 2, own: { open: 0, shut: 1 } });
  });

  it("X at layer 0 with a Group shut opens it again, leaving no fold", () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    const [group] = topGroups();
    collapseGroup(live().id, group!.id);
    expect(expandOneLayer()).toBe(true);
    expect(foldValue()).toBeUndefined();
    expect(expandOneLayer()).toBe(false);
  });

  it("C at the top layer with a Group opened folds it back, to the top layer alone", () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    collapseAll();
    collapseAll();
    const [group] = topGroups();
    markHub(group!.members[0]!, group!.id, 2);
    expandHub(brain, group!.members[0]!);
    expect(foldValue()).toEqual({ layer: 2, open: [group!.id] });
    expect(collapseAll()).toBe(true);
    expect(foldValue()).toEqual({ layer: 2 });
    expect(collapseAll()).toBe(false);
  });

  it("below the top, C still goes up one layer and drops the own entries", () => {
    setLiveGrouping({ keys: [...COMMUNITIES] });
    const [group] = topGroups();
    collapseGroup(live().id, group!.id);
    expect(collapseAll()).toBe(true);
    expect(foldValue()).toEqual({ layer: 1 });
  });
});

// quiet-scene/136: a double click on a folded Group's legend row expands it, as its hub's click does.
describe("expandGroup: a double click on a folded Group's legend row", () => {
  it("lifts a Group's own fold, and does nothing to a Group that is not folded", () => {
    const line = setLiveGrouping({ keys: [...COMMUNITIES] });
    const [group, other] = topGroups();
    expect(expandGroup(line.id, group!.id)).toBe(false);
    collapseGroup(line.id, group!.id);
    expect(expandGroup(line.id, other!.id)).toBe(false);
    expect(expandGroup(line.id, group!.id)).toBe(true);
    expect(foldValue()).toBeUndefined();
  });

  it("opens a Group the layer folds by name, and answers false for another line or an unknown id", () => {
    const line = setLiveGrouping({ keys: [...COMMUNITIES] });
    const [group] = topGroups();
    collapseAll();
    collapseAll();
    expect(expandGroup("another-line", group!.id)).toBe(false);
    expect(expandGroup(line.id, "not-a-group")).toBe(false);
    expect(expandGroup(line.id, group!.id)).toBe(true);
    expect(foldValue()).toEqual({ layer: 2, open: [group!.id] });
  });
});

describe("clickCollects: Shift, Ctrl, ⌘ or an armed Select tool", () => {
  const plain = { shiftKey: false, ctrlKey: false, metaKey: false };
  afterEach(() => useSelectionToolStore.getState().setTool("none"));

  it("a plain click does not", () => {
    expect(clickCollects(plain)).toBe(false);
  });

  it("each modifier does", () => {
    expect(clickCollects({ ...plain, shiftKey: true })).toBe(true);
    expect(clickCollects({ ...plain, ctrlKey: true })).toBe(true);
    expect(clickCollects({ ...plain, metaKey: true })).toBe(true);
  });

  it("so does the armed Select tool, as SelectionHandler treats it", () => {
    useSelectionToolStore.getState().setTool("select");
    expect(clickCollects(plain)).toBe(true);
  });
});
