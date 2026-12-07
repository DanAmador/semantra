import { describe, expect, it } from "vitest";

import type { GroupingResult } from "../groupings/activeGroupings";
import type { GroupingGroup } from "../groupings/groupingMembership";

import { louvainFoldHierarchy } from "./foldHierarchy";
import { foldedOutlineFor, foldNestedOutline, groupNamer } from "./foldOutline";
import type { FoldSource } from "./foldPlan";


import { buildOutlineTerritories } from "@/features/scene/graph/view/Graph/Territories/outlineTerritories";

/**
 * When a Group opens its children draw their own territories inside its (ticket
 * semantra/supernodes/045). The Scene draws Communities at the top rung only; this adds the finer
 * rungs a fold has reached to the territories' copy of the Grouping, so each folded Group is a
 * region nested in the Group it came from.
 */

// Rung 1: A, B and C. Rung 2 (the top): A with B, and C. The loose nodes are alone in both.
const A = ["a1", "a2", "a3", "a4", "a5"];
const B = ["b1", "b2", "b3", "b4"];
const C = ["c1", "c2", "c3"];
const NODES = [...A, ...B, ...C, "x1", "x2"].sort();
const cluster = (of: (id: string) => number) => NODES.map(of);
const RUNG1 = cluster((id) => (A.includes(id) ? 0 : B.includes(id) ? 1 : C.includes(id) ? 2 : id === "x1" ? 3 : 4));
const RUNG2 = cluster((id) => (A.includes(id) || B.includes(id) ? 0 : C.includes(id) ? 1 : id === "x1" ? 2 : 3));
const HIERARCHY = louvainFoldHierarchy({ nodes: NODES, levels: [RUNG1, RUNG2] });
const [GA, GB, GC] = ["louvain@1:a1", "louvain@1:b1", "louvain@1:c1"];
const GAB = "louvain:a1";
const GCC = "louvain:c1";

const top = (id: string, memberCount: number): GroupingGroup => ({
  id,
  label: `Around ${id}`,
  level: 0,
  parentId: null,
  memberCount,
  keyIndex: 0,
  character: "structural",
  other: false,
});
const OUTLINE: GroupingResult = {
  queryId: "grouping:live",
  handle: "grouping_live",
  spec: { keys: [{ kind: "algorithm", algorithm: "louvain" }] },
  groups: [top(GAB, 9), top(GCC, 3)],
  membership: new Map<string, readonly string[]>([
    ...[...A, ...B].map((id): [string, readonly string[]] => [id, [GAB]]),
    ...C.map((id): [string, readonly string[]] => [id, [GCC]]),
  ]),
  character: "structural",
};
const nameOf = (id: string) => `Name of ${id}`;

describe("foldNestedOutline: the finer Groups a fold has reached, inside the Groups the Scene draws", () => {
  it("draws the folded rung-1 Groups as regions inside their top Group", () => {
    const nested = foldNestedOutline(OUTLINE, HIERARCHY, { layer: 1 }, nameOf);
    expect(nested.membership.get("a1")).toEqual([GAB, GA]);
    expect(nested.membership.get("b4")).toEqual([GAB, GB]);
    expect(nested.membership.get("c2")).toEqual([GCC, GC]);
    // The loose nodes were in no Group and still are.
    expect(nested.membership.has("x1")).toBe(false);
    expect(nested.groups.map((group) => group.id)).toEqual([GAB, GCC, GA, GB, GC]);
    expect(nested.groups.find((group) => group.id === GA)).toMatchObject({
      label: "Name of louvain@1:a1",
      level: 1,
      parentId: GAB,
      memberCount: 5,
      keyIndex: 0,
      character: "structural",
      other: false,
    });
    expect(nested.foldGroupIds).toEqual(new Set([GA, GB, GC]));
    // The Grouping itself is untouched: its line, its spec, its own Groups.
    expect(nested.queryId).toBe(OUTLINE.queryId);
    expect(nested.groups.slice(0, 2)).toEqual(OUTLINE.groups);
    expect(OUTLINE.membership.get("a1")).toEqual([GAB]);
  });

  it("turns into territories: each folded Group a region, the top Group its family", () => {
    const nested = foldNestedOutline(OUTLINE, HIERARCHY, { layer: 1 }, nameOf);
    const territories = buildOutlineTerritories(nested);
    expect(territories.regions.map((region) => region.groupId).sort()).toEqual([GA, GB, GC].sort());
    expect(territories.families.map((family) => family.groupId).sort()).toEqual([GAB, GCC].sort());
    expect(territories.nested).toBe(true);
    // Without the fold the top Groups were the regions.
    expect(buildOutlineTerritories(OUTLINE).regions.map((region) => region.groupId).sort()).toEqual([GAB, GCC]);
  });

  it("is the Grouping as it was when the top rung is folded: nothing inside to draw", () => {
    expect(foldNestedOutline(OUTLINE, HIERARCHY, { layer: 2 }, nameOf)).toBe(OUTLINE);
    expect(foldNestedOutline(OUTLINE, HIERARCHY, { layer: 5 }, nameOf)).toBe(OUTLINE);
  });

  it("is the Grouping as it was with nothing folded", () => {
    expect(foldNestedOutline(OUTLINE, HIERARCHY, { layer: 0 }, nameOf)).toBe(OUTLINE);
  });

  it("opens a Group: its children draw their own territories inside its", () => {
    // Folded to the top, then the A and B Group opened: its two children are the units.
    const nested = foldNestedOutline(OUTLINE, HIERARCHY, { layer: 2, open: [GAB] }, nameOf);
    expect(nested.membership.get("a1")).toEqual([GAB, GA]);
    expect(nested.membership.get("b1")).toEqual([GAB, GB]);
    // The other top Group is still folded to its hub: it draws its own territory, nothing inside.
    expect(nested.membership.get("c1")).toEqual([GCC]);
    expect(nested.foldGroupIds).toEqual(new Set([GA, GB]));
  });

  it("draws the territory of a Group shut on its own, with the fold at layer 0", () => {
    const nested = foldNestedOutline(OUTLINE, HIERARCHY, { layer: 0, shut: [GA] }, nameOf);
    expect(nested.membership.get("a3")).toEqual([GAB, GA]);
    expect(nested.membership.get("b3")).toEqual([GAB]);
    expect(nested.foldGroupIds).toEqual(new Set([GA]));
  });

  it("counts the nodes each added Group holds", () => {
    const nested = foldNestedOutline(OUTLINE, HIERARCHY, { layer: 1 }, nameOf);
    expect(Object.fromEntries(nested.groups.map((group) => [group.id, group.memberCount]))).toEqual({
      [GAB]: 9,
      [GCC]: 3,
      [GA]: 5,
      [GB]: 4,
      [GC]: 3,
    });
  });

  it("keeps a node the Scene put in 'other', and a node alone in its cluster, where they were", () => {
    const withOther: GroupingResult = {
      ...OUTLINE,
      groups: [...OUTLINE.groups, { ...top("other", 1), other: true }],
      membership: new Map([...OUTLINE.membership, ["c3", ["other"]]]),
    };
    const nested = foldNestedOutline(withOther, HIERARCHY, { layer: 1 }, nameOf);
    expect(nested.membership.get("c3")).toEqual(["other"]);
    expect(nested.membership.has("x2")).toBe(false);
  });

  it("draws only as many nested regions as the territories can hold, the largest Groups first", () => {
    // Two regions are drawn already (the two top Groups); room for four leaves room for two units.
    const nested = foldNestedOutline(OUTLINE, HIERARCHY, { layer: 1 }, nameOf, 4);
    expect(nested.foldGroupIds).toEqual(new Set([GA, GB]));
    expect(nested.membership.get("a1")).toEqual([GAB, GA]);
    expect(nested.membership.get("b1")).toEqual([GAB, GB]);
    // The smallest stays in the Group the Scene draws, and so seeds its territory there.
    expect(nested.membership.get("c1")).toEqual([GCC]);
    const regions = buildOutlineTerritories(nested).regions;
    expect(regions.length).toBeLessThanOrEqual(4);
    expect(regions.map((region) => region.groupId).sort()).toEqual([GA, GB, GCC].sort());
  });

  it("draws every unit when they fit, and none when the territories are full already", () => {
    expect(foldNestedOutline(OUTLINE, HIERARCHY, { layer: 1 }, nameOf, 5).foldGroupIds?.size).toBe(3);
    expect(foldNestedOutline(OUTLINE, HIERARCHY, { layer: 1 }, nameOf, 2)).toBe(OUTLINE);
    expect(foldNestedOutline(OUTLINE, HIERARCHY, { layer: 1 }, nameOf, 0)).toBe(OUTLINE);
  });

  it("breaks a tie between equal Groups by id, so the same Scene draws the same regions", () => {
    // Two Groups of three nodes each, in one top Group, and room for one nested region.
    const nodes = ["a1", "a2", "a3", "b1", "b2", "b3"];
    const finer = louvainFoldHierarchy({ nodes, levels: [[0, 0, 0, 1, 1, 1], [0, 0, 0, 0, 0, 0]] });
    const tied: GroupingResult = {
      ...OUTLINE,
      groups: [top(GAB, 6)],
      membership: new Map(nodes.map((id): [string, readonly string[]] => [id, [GAB]])),
    };
    const nested = foldNestedOutline(tied, finer, { layer: 1 }, nameOf, 2);
    expect(nested.foldGroupIds).toEqual(new Set(["louvain@1:a1"]));
    expect(nested.membership.get("b1")).toEqual([GAB]);
  });

  it("is a different Grouping for the territories to rebuild from, whatever the fold", () => {
    const one = foldNestedOutline(OUTLINE, HIERARCHY, { layer: 1 }, nameOf);
    const two = foldNestedOutline(OUTLINE, HIERARCHY, { layer: 1, shut: [GC] }, nameOf);
    expect(one.foldKey).toBeDefined();
    expect(one.foldKey).not.toBe(two.foldKey);
  });
});

describe("foldedOutlineFor: the same result for the same inputs", () => {
  it("hands back the one object while the Grouping, the hierarchy and the fold are the same, so the territories do not rebuild", () => {
    const first = foldedOutlineFor(OUTLINE, HIERARCHY, { layer: 1 }, nameOf);
    expect(foldedOutlineFor(OUTLINE, HIERARCHY, { layer: 1 }, nameOf)).toBe(first);
    expect(foldedOutlineFor(OUTLINE, HIERARCHY, { layer: 1, open: [] }, nameOf)).toBe(first);
    expect(foldedOutlineFor(OUTLINE, HIERARCHY, { layer: 2, open: [GAB] }, nameOf)).not.toBe(first);
    expect(foldedOutlineFor({ ...OUTLINE }, HIERARCHY, { layer: 1 }, nameOf)).not.toBe(first);
  });
});

describe("groupNamer: what the added Groups are called", () => {
  const source: FoldSource = {
    nodes: NODES.map((id) => ({ id, label: `${id}.ts` })),
    links: [
      ["a1", "a2"], ["a2", "a3"], ["a2", "a4"], ["a5", "a1"],
      ["b1", "b2"], ["b1", "b3"],
      ["c1", "c2"],
    ].map(([from, to], index) => ({ key: `e${index}`, source: from!, target: to! })),
  };

  it("uses the Scene's own name, else 'Around' the best-linked member, as the legend does", () => {
    const named = louvainFoldHierarchy({ nodes: NODES, levels: [RUNG1, RUNG2] }, new Map([[GAB, "The big one"]]));
    const name = groupNamer(source, named);
    expect(name(GAB)).toBe("The big one");
    expect(name(GA)).toBe("Around a2.ts");
    expect(name(GB)).toBe("Around b1.ts");
    // c1 and c2 tie at one link each: the smaller label wins.
    expect(name(GC)).toBe("Around c1.ts");
  });
});
