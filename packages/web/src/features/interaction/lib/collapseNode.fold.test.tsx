// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { collapseNode, expandNode } from "./collapseNode";
import { collapseCommunities, communityFoldOf, expandCommunities } from "./communityFold";

import { createGraphologyBrain, type GraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { liveGroupingLine, setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { all, derive, filter } from "@/entities/query/model/derivedQuery";
import type { GroupingKey } from "@/entities/query/model/grouping";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { clearLocalizedTugsForTest, getActiveLocalizedTugs } from "@/features/scene/derivation/attractTugLowering";
import { foldPlanOf } from "@/features/scene/derivation/fold/foldPlanStore";
import { clearPipelineCache } from "@/features/scene/derivation/pipelineResolvers";
import { useDerivationSync } from "@/features/scene/derivation/useDerivationSync";
import { useGraphProjection } from "@/features/scene/graph/view/Graph/projection/useGraphProjection";

/**
 * An opened file's fold (067) and a Grouping's fold (supernodes 044, 050) on one Scene: neither
 * undoes the other. The Grouping is two nested field keys, as in `foldSync.test.tsx`, so the
 * Groups are known without running Louvain; a Communities fold takes the same plan and the same
 * `system:fold-hide`. Group B's nodes are the opened file's graph, hung under the `file` node.
 */

afterEach(() => {
  cleanup();
  clearLocalizedTugsForTest();
  vi.useRealTimers();
  useNamedQueryStore.getState().clear();
});

const OPENED = "opened-b";
/** The longer of the two tugs, Expand's. */
const EXPAND_TUG_DURATION_MS = 320;
const A = ["a1", "a2", "a3", "a4", "a5"];
const B = ["b1", "b2", "b3", "b4"];
const C = ["c1", "c2", "c3"];
const LINKS = [
  ["a1", "a2"], ["a2", "a3"], ["a3", "a4"], ["a4", "a5"], ["a5", "a1"], ["a1", "a3"],
  ["b1", "b2"], ["b2", "b3"], ["b3", "b4"], ["b4", "b1"],
  ["c1", "c2"], ["c2", "c3"],
  ["a2", "b1"], ["a3", "b1"], ["a4", "c1"], ["b3", "c2"], ["a1", "x1"], ["c3", "x2"],
];
const KEYS: GroupingKey[] = [
  { kind: "field", field: "super" },
  { kind: "field", field: "group" },
];

const seedBrain = (): GraphologyBrain => {
  const brain = createGraphologyBrain();
  const place = (id: string): Record<string, string> =>
    A.includes(id)
      ? { super: "AB", group: "A" }
      : B.includes(id)
        ? { super: "AB", group: "B", importedDatasetId: OPENED }
        : C.includes(id)
          ? { super: "CC", group: "C" }
          : {};
  for (const id of [...A, ...B, ...C, "x1", "x2", "file"]) {
    brain.mutate.addNode(id, { id, label: id, type: id === "file" ? "file" : "Func", active: true, properties: place(id) });
  }
  const link = (key: string, source: string, target: string, properties?: Record<string, string>) =>
    brain.mutate.addEdge(key, source, target, { id: key, source, target, type: "calls", active: true, ...(properties ? { properties } : {}) });
  LINKS.forEach(([source, target], index) => link(`e${index}`, source!, target!));
  // The bridge from the file node to the opened graph's root, stamped with the opened Dataset.
  link("bridge", "file", "b1", { importedDatasetId: OPENED });
  return brain;
};

const fold = { nodeIds: B, members: derive(all(), [filter("importedDatasetId", "=", OPENED)]) };

const nextFrame = async () => {
  await act(async () => {
    vi.advanceTimersToNextFrame();
  });
};

const mount = async (brain: GraphologyBrain = seedBrain(), keys: GroupingKey[] = KEYS) => {
  clearPipelineCache();
  // The tug's clock too: a tug still running shows the nodes it pulls in, over the hide.
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout", "Date"] });
  useGraphStore.setState({ brain });
  const hook = renderHook(() => {
    useDerivationSync();
    return useGraphProjection();
  });
  await nextFrame();
  act(() => {
    setLiveGrouping({ keys });
  });
  await nextFrame();
  return { brain, hook };
};

/** The nodes the Scene shows. */
const shown = (brain: GraphologyBrain) => {
  const ids: string[] = [];
  brain.graph.forEachNode((id, attrs) => {
    if (attrs.active !== false) ids.push(id);
  });
  return ids.sort();
};

const setGroupingFold = async (layer: number | null) => {
  const id = liveGroupingLine(useNamedQueryStore.getState().queries)!.id;
  await act(async () => {
    await runQueryCommand({ family: "grouping", kind: "setFold", id, fold: layer === null ? null : { layer } });
  });
  await nextFrame();
};

/** A menu press, then the tug's run (the hide waits for it) and the derivation's frames. */
const press = async (run: () => void) => {
  act(run);
  await act(async () => {
    vi.advanceTimersByTime(EXPAND_TUG_DURATION_MS + 50);
  });
  await nextFrame();
  await nextFrame();
};

describe("an opened file's fold beside a Grouping's fold", () => {
  it("keeps the Grouping folded through the file's Collapse and Expand", async () => {
    const { brain } = await mount();
    await setGroupingFold(1);
    expect(shown(brain)).toEqual(["a1", "b1", "c2", "file", "x1", "x2"]);

    // Collapse the file: its whole graph goes, Group B's hub with it; A and C keep their hubs.
    await press(() => collapseNode(brain, "file", fold));
    expect(shown(brain)).toEqual(["a1", "c2", "file", "x1", "x2"]);
    expect(brain.graph.getNodeAttribute("a2", "foldedInto")).toBe("a1");
    expect([...foldPlanOf(brain).hubOf.values()]).not.toContain("b1");

    // Expand the file: Group B comes back folded behind its hub, not opened out. Its tug pulls
    // only the hub: a tug shows what it pulls, so a folded member in it would open while it runs.
    await press(() => {
      expandNode(brain, "file", fold);
      expect(getActiveLocalizedTugs().map((tug) => [...tug.nodeIds])).toEqual([["b1"]]);
    });
    expect(shown(brain)).toEqual(["a1", "b1", "c2", "file", "x1", "x2"]);
    expect(brain.graph.getNodeAttribute("b2", "foldedInto")).toBe("b1");
    expect(brain.graph.getNodeAttribute("b1", "foldMemberCount")).toBe(4);
  });

  it("keeps the file folded through the Grouping's Collapse and Expand", async () => {
    const { brain } = await mount();
    await press(() => collapseNode(brain, "file", fold));
    const withoutB = [...A, ...C, "file", "x1", "x2"].sort();
    expect(shown(brain)).toEqual(withoutB);

    await setGroupingFold(1);
    expect(shown(brain)).toEqual(["a1", "c2", "file", "x1", "x2"]);

    // Open the Grouping all the way: the file's graph stays folded.
    await setGroupingFold(null);
    expect(shown(brain)).toEqual(withoutB);
    expect(brain.graph.getEdgeAttribute("bridge", "active")).toBe(false);
  });
});

/**
 * The same two folds with a real Communities Grouping (Louvain's levels, the Scene menu's Collapse
 * and Expand, 050). A ring of 24 triangles, each linked to the next, as in `communityFold.test.ts`:
 * its first level is the triangles. The first four triangles are the opened file's graph, hung
 * under a `file` node by one bridge.
 */
const OPENED_TRIANGLES = 4;
const ringWithOpenedFile = (): GraphologyBrain => {
  const brain = createGraphologyBrain();
  const triangles = Array.from({ length: 24 }, (_unused, c) => [0, 1, 2].map((n) => `n${c}_${n}`));
  triangles.forEach((members, c) => {
    for (const id of members) {
      brain.mutate.addNode(id, {
        id,
        label: id,
        type: "Func",
        active: true,
        properties: c < OPENED_TRIANGLES ? { importedDatasetId: OPENED } : {},
      });
    }
  });
  brain.mutate.addNode("file", { id: "file", label: "file", type: "file", active: true, properties: {} });
  let at = 0;
  const link = (a: string, b: string, properties?: Record<string, string>) => {
    brain.mutate.addEdge(`r${at}`, a, b, { id: `r${at}`, source: a, target: b, type: "calls", active: true, ...(properties ? { properties } : {}) });
    at += 1;
  };
  for (const members of triangles) {
    for (let i = 0; i < members.length; i += 1) for (let j = i + 1; j < members.length; j += 1) link(members[i]!, members[j]!);
  }
  triangles.forEach((members, c) => link(members[0]!, triangles[(c + 1) % triangles.length]![2]!));
  link("file", "n0_0", { importedDatasetId: OPENED });
  return brain;
};
const openedIds = Array.from({ length: OPENED_TRIANGLES }, (_unused, c) => [0, 1, 2].map((n) => `n${c}_${n}`)).flat();
const ringFold = { nodeIds: openedIds, members: derive(all(), [filter("importedDatasetId", "=", OPENED)]) };
const COMMUNITIES: GroupingKey[] = [{ kind: "algorithm", algorithm: "louvain" }];

const communities = (brain: GraphologyBrain) => communityFoldOf(brain, useNamedQueryStore.getState().queries)!;
const pressCommunities = async (run: () => Promise<unknown>) => {
  await act(async () => {
    await run();
  });
  await nextFrame();
  await nextFrame();
};

describe("an opened file's fold beside a Communities fold (Louvain)", () => {
  it("keeps the Communities fold through the file's Collapse and Expand", async () => {
    const { brain } = await mount(ringWithOpenedFile(), COMMUNITIES);
    expect(communities(brain).rungs).toBeGreaterThan(0);
    await pressCommunities(() => collapseCommunities(communities(brain)));
    expect(communities(brain).layer).toBe(1);
    const folded = shown(brain);
    // Folded: one hub a triangle, far fewer nodes than the 73.
    expect(folded.length).toBeLessThan(40);
    expect(foldPlanOf(brain).hubOf.size).toBeGreaterThan(0);

    await press(() => collapseNode(brain, "file", ringFold));
    const withoutFile = shown(brain);
    expect(withoutFile.filter((id) => openedIds.includes(id))).toEqual([]);
    // Every other hub stays a hub: the Communities fold is not undone. The file node, folded into
    // the first triangle's community, is the one member of it left, so it stands for it now.
    expect(folded).not.toContain("file");
    expect(withoutFile).toEqual([...folded.filter((id) => !openedIds.includes(id)), "file"].sort());
    expect(communities(brain).layer).toBe(1);

    // Expand the file: its triangles come back folded behind their hubs, not opened out.
    await press(() => expandNode(brain, "file", ringFold));
    expect(shown(brain)).toEqual(folded);
  });

  it("keeps the file folded through the Communities Collapse and Expand", async () => {
    const { brain } = await mount(ringWithOpenedFile(), COMMUNITIES);
    await press(() => collapseNode(brain, "file", ringFold));
    const withoutOpened: string[] = [];
    brain.graph.forEachNode((id) => {
      if (!openedIds.includes(id)) withoutOpened.push(id);
    });
    withoutOpened.sort();
    expect(shown(brain)).toEqual(withoutOpened);

    await pressCommunities(() => collapseCommunities(communities(brain)));
    expect(communities(brain).layer).toBe(1);
    expect(shown(brain).filter((id) => openedIds.includes(id))).toEqual([]);
    expect(shown(brain).length).toBeLessThan(withoutOpened.length);

    await pressCommunities(() => expandCommunities(communities(brain)));
    expect(communities(brain).layer).toBe(0);
    expect(shown(brain)).toEqual(withoutOpened);
    expect(brain.graph.getEdgeAttribute(brain.graph.edges("file")[0]!, "active")).toBe(false);
  });
});
