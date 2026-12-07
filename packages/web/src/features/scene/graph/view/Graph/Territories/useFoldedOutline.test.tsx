// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { buildTerritoryModel, territoryGroupFor } from "./territoryModel";
import { useFoldedOutline } from "./useFoldedOutline";

import { createGraphologyBrain, type GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { foldHierarchyOf } from "@/features/scene/derivation/fold/foldSync";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";
import { clearPipelineCache } from "@/features/scene/derivation/pipelineResolvers";

/**
 * The territories' Grouping while a fold climbs Communities (ticket semantra/supernodes/045), on a
 * graph with two levels of Louvain: a ring of 24 triangles, each joined to the next by one link.
 * Louvain finds the 24 triangles, then 12 pairs of them (found by running it; the test below
 * checks the rungs first, so a change in Louvain says so here).
 */

afterEach(() => {
  cleanup();
  useNamedQueryStore.getState().clear();
});

const seed = (): GraphologyBrain => {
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

const setFold = async (fold: { layer: number; open?: string[]; shut?: string[] } | null) => {
  const id = liveGroupingLine(useNamedQueryStore.getState().queries)!.id;
  await act(async () => {
    await runQueryCommand({ family: "grouping", kind: "setFold", id, fold });
  });
};

const mount = () => {
  const brain = seed();
  useGraphStore.setState({ brain });
  setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
  const outlineNow = () => getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline;
  const hook = renderHook(() => useFoldedOutline(outlineNow()));
  return { brain, hook, outlineNow };
};

describe("useFoldedOutline", () => {
  it("has the rungs the test counts on: 24 triangles under 12 pairs of them", () => {
    const { brain } = mount();
    const live = liveGroupingLine(useNamedQueryStore.getState().queries)!;
    const { hierarchy } = foldHierarchyOf(brain, { keys: live.producer.keys }, useNamedQueryStore.getState().queries);
    expect(hierarchy.rungs).toBe(2);
  });

  it("is the Grouping as it came with nothing folded, and when only the top rung is", async () => {
    const { hook, outlineNow } = mount();
    expect(hook.result.current).toBe(outlineNow());
    await setFold({ layer: 2 });
    hook.rerender();
    expect(hook.result.current).toBe(outlineNow());
  });

  it("nests the folded Groups inside the top Groups, and opens them again when the fold goes up a rung", async () => {
    const { hook, outlineNow } = mount();
    const plain = outlineNow()!;
    await setFold({ layer: 1 });
    hook.rerender();
    const nested = hook.result.current!;
    expect(nested).not.toBe(plain);
    expect(nested.queryId).toBe(plain.queryId);
    // The 24 triangles are the finer Groups inside the 12 pairs the Scene draws.
    expect(plain.groups).toHaveLength(12);
    expect(nested.groups).toHaveLength(36);
    expect(nested.foldGroupIds?.size).toBe(24);
    const path = nested.membership.get("n0_1")!;
    expect(path).toHaveLength(2);
    expect(path[0]).toBe(plain.membership.get("n0_1")![0]);
    // The legend and the hide list read the line's own result: it is untouched.
    expect(outlineNow()).toBe(plain);
    expect(plain.groups.map((group) => group.id)).toEqual(nested.groups.slice(0, 12).map((group) => group.id));

    await setFold({ layer: 2 });
    hook.rerender();
    expect(hook.result.current).toBe(plain);
    await setFold(null);
    hook.rerender();
    expect(hook.result.current).toBe(plain);
  });

  it("gives a nested territory no Group to act on, since the line does not hold the Group the fold made", async () => {
    const { brain, hook } = mount();
    await setFold({ layer: 1 });
    hook.rerender();
    const nested = hook.result.current!;
    const model = buildTerritoryModel(brain, nested);
    const { regions, families } = model.territories;
    expect(regions).toHaveLength(24);
    expect(regions.every((region) => nested.foldGroupIds?.has(region.groupId))).toBe(true);
    // A menu, a click-select or a path built on a fold-made id would find no members: none is offered.
    for (const region of regions) expect(territoryGroupFor(model, { kind: "region", index: region.index })).toBeUndefined();
    // The Groups the Scene draws are still the line's own.
    expect(families).toHaveLength(12);
    for (const family of families) {
      expect(territoryGroupFor(model, { kind: "family", index: family.index })).toMatchObject({ groupId: family.groupId });
    }
  });

  it("gives the same object back while nothing changed, so the territories do not rebuild", async () => {
    const { hook } = mount();
    await setFold({ layer: 1 });
    hook.rerender();
    const first = hook.result.current;
    hook.rerender();
    expect(hook.result.current).toBe(first);
  });

  it("leaves a Grouping that is not Communities alone as it came", async () => {
    const { brain } = mount();
    setLiveGrouping({ keys: [{ kind: "field", field: "kind" }] });
    const outline = getActiveGroupings(brain, useNamedQueryStore.getState().queries).outline;
    await setFold({ layer: 1 });
    const hook = renderHook(() => useFoldedOutline(outline));
    expect(hook.result.current).toBe(outline);
  });
});
