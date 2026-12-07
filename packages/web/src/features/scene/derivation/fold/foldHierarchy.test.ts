import { describe, expect, it } from "vitest";

import {
  foldHierarchyFor,
  louvainFoldHierarchy,
  membershipFoldHierarchy,
  NO_FOLD_HIERARCHY,
  sameFoldHierarchy,
  skipEmptyRungs,
  type FoldHierarchy,
} from "./foldHierarchy";
import { foldPlan } from "./foldPlan";

import type { GroupingGroup, GroupingMembership } from "../groupings/groupingMembership";

import type { GroupingKey } from "@/entities/query/model/grouping";

// Nine nodes, sorted as the Worker sorts them. Finest rung: {a1,a2} {a3,a4,a5} {b1,b2} and b3
// alone; top rung: {a1..a5} and {b1,b2,b3}.
const NODES = ["a1", "a2", "a3", "a4", "a5", "b1", "b2", "b3", "z9"];
const FINE = [0, 0, 1, 1, 1, 2, 2, 3, 4];
const TOP = [0, 0, 0, 0, 0, 1, 1, 1, 2];

describe("louvainFoldHierarchy", () => {
  const hierarchy = louvainFoldHierarchy({ nodes: NODES, levels: [FINE, TOP] });

  it("makes a Group of every cluster of two or more nodes, and none of a node alone", () => {
    expect([...hierarchy.groups.keys()].sort()).toEqual([
      "louvain:a1",
      "louvain:b1",
      "louvain@1:a1",
      "louvain@1:a3",
      "louvain@1:b1",
    ]);
    expect(hierarchy.rungs).toBe(2);
    expect(hierarchy.chainOf("z9")).toEqual([]);
    expect(hierarchy.chainOf("not-a-node")).toEqual([]);
  });

  it("keeps the id the Scene draws for the top rung and puts the level in a finer rung's id", () => {
    // louvain@1:a1 and louvain:a1 would collide without the level: a coarser Group's smallest
    // member is the smallest member of one of its finer Groups.
    expect(hierarchy.rungOf("louvain:a1")).toBe(2);
    expect(hierarchy.rungOf("louvain@1:a1")).toBe(1);
    expect(new Set(hierarchy.groups.keys()).size).toBe(hierarchy.groups.size);
  });

  it("finds a node's Group at each rung, coarsest first, and a Group's parent and children", () => {
    expect(hierarchy.chainOf("a4")).toEqual(["louvain:a1", "louvain@1:a3"]);
    expect(hierarchy.groupAt("a4", 1)).toBe("louvain@1:a3");
    expect(hierarchy.groupAt("a4", 2)).toBe("louvain:a1");
    // b3 is alone at the finest rung: its only Group is the top one.
    expect(hierarchy.chainOf("b3")).toEqual(["louvain:b1"]);
    expect(hierarchy.groupAt("b3", 1)).toBeNull();
    expect(hierarchy.parentOf("louvain@1:a3")).toBe("louvain:a1");
    expect(hierarchy.parentOf("louvain:a1")).toBeNull();
    expect([...hierarchy.childrenOf("louvain:a1")].sort()).toEqual(["louvain@1:a1", "louvain@1:a3"]);
    expect(hierarchy.memberCount("louvain:b1")).toBe(3);
    expect(hierarchy.groups.get("louvain:a1")!.members).toEqual(["a1", "a2", "a3", "a4", "a5"]);
  });

  it("has one rung for a single level and none for no levels", () => {
    expect(louvainFoldHierarchy({ nodes: NODES, levels: [TOP] }).rungs).toBe(1);
    expect(louvainFoldHierarchy({ nodes: NODES, levels: [] })).toMatchObject({ rungs: 0 });
  });
});

const group = (id: string, parentId: string | null, memberCount: number, extra: Partial<GroupingGroup> = {}): GroupingGroup => ({
  id,
  label: id,
  level: parentId === null ? 0 : 1,
  parentId,
  memberCount,
  keyIndex: 0,
  character: "structural",
  other: false,
  ...extra,
});

describe("membershipFoldHierarchy", () => {
  // src holds src/ui (a, b) and src/lib (c, d, e, which holds src/lib/deep: d, e); docs holds f, g;
  // "other" holds h, i; node j is in a Group of one.
  const membership: GroupingMembership = {
    groups: [
      group("src", null, 5),
      group("src/ui", "src", 2),
      group("src/lib", "src", 3),
      group("src/lib/deep", "src/lib", 2),
      group("docs", null, 2),
      group("one", null, 1),
      group("other", null, 2, { other: true }),
    ],
    membership: new Map([
      ["a", ["src", "src/ui"]],
      ["b", ["src", "src/ui"]],
      ["c", ["src", "src/lib"]],
      ["d", ["src", "src/lib", "src/lib/deep"]],
      ["e", ["src", "src/lib", "src/lib/deep"]],
      ["f", ["docs"]],
      ["g", ["docs"]],
      ["h", ["other"]],
      ["i", ["other"]],
      ["j", ["one"]],
    ]),
    character: "structural",
  };
  const hierarchy = membershipFoldHierarchy(membership);

  it("folds the leaf-most Groups first: a Group folds at its height plus one", () => {
    expect(hierarchy.rungOf("src/ui")).toBe(1);
    expect(hierarchy.rungOf("src/lib/deep")).toBe(1);
    expect(hierarchy.rungOf("docs")).toBe(1);
    expect(hierarchy.rungOf("src/lib")).toBe(2);
    expect(hierarchy.rungOf("src")).toBe(3);
    expect(hierarchy.rungs).toBe(3);
  });

  it("leaves out other, a Group of one node and a node in no Group", () => {
    expect(hierarchy.groups.has("other")).toBe(false);
    expect(hierarchy.groups.has("one")).toBe(false);
    expect(hierarchy.chainOf("h")).toEqual([]);
    expect(hierarchy.chainOf("j")).toEqual([]);
  });

  it("lists a node's Groups outermost first, with a ragged gap at the rung it skips", () => {
    expect(hierarchy.chainOf("d")).toEqual(["src", "src/lib", "src/lib/deep"]);
    expect(hierarchy.groupAt("c", 1)).toBeNull();
    expect(hierarchy.groupAt("c", 2)).toBe("src/lib");
    expect(hierarchy.parentOf("src/lib/deep")).toBe("src/lib");
    expect(hierarchy.groups.get("src")!.members).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("has nothing to fold when no Group is foldable", () => {
    expect(membershipFoldHierarchy({ groups: [], membership: new Map(), character: "category" })).toBe(NO_FOLD_HIERARCHY);
  });
});

describe("foldHierarchyFor", () => {
  const communities: GroupingKey = { kind: "algorithm", algorithm: "louvain" };
  const folder: GroupingKey = { kind: "folder" };
  const flat: GroupingMembership = {
    groups: [group("kind:Func", null, 3)],
    membership: new Map([["a", ["kind:Func"]], ["b", ["kind:Func"]], ["c", ["kind:Func"]]]),
    character: "category",
  };
  const rungs = { nodes: NODES, levels: [FINE, TOP] };

  it("uses Louvain's levels for Communities alone", () => {
    expect(foldHierarchyFor([communities], flat, rungs).rungs).toBe(2);
  });

  it("uses the Grouping's own tree for any other key list, Communities among them", () => {
    expect(foldHierarchyFor([folder], flat, rungs).rungs).toBe(1);
    expect(foldHierarchyFor([communities, folder], flat, rungs).rungs).toBe(1);
    expect(foldHierarchyFor([folder, communities], flat, rungs).rungs).toBe(1);
  });

  it("folds a flat key in one rung", () => {
    const hierarchy = foldHierarchyFor([{ kind: "field", field: "kind" }], flat, null);
    expect(hierarchy.rungs).toBe(1);
    expect(hierarchy.groupAt("a", 1)).toBe("kind:Func");
  });

  it("folds nothing before the first result, or when the Grouping cannot run", () => {
    expect(foldHierarchyFor([communities], { ...flat, pending: "first" }, null)).toBe(NO_FOLD_HIERARCHY);
    expect(foldHierarchyFor([communities], flat, null)).toBe(NO_FOLD_HIERARCHY);
    expect(foldHierarchyFor([folder], { ...flat, unavailable: "no" }, null)).toBe(NO_FOLD_HIERARCHY);
  });
});

// What a fold at a layer shows: each folded Group with the nodes it holds.
const shownAt = (hierarchy: FoldHierarchy, ids: readonly string[], layer: number): string =>
  [...foldPlan({ nodes: ids.map((id) => ({ id })), links: [] }, hierarchy, { layer }).hubs.values()]
    .map((hub) => `${hub.groupId}=${hub.members.join(",")}`)
    .sort()
    .join(" | ");

const expectEveryPressChangesTheScene = (hierarchy: FoldHierarchy, ids: readonly string[]): void => {
  for (let layer = 1; layer <= hierarchy.rungs; layer += 1) {
    expect(shownAt(hierarchy, ids, layer)).not.toBe(shownAt(hierarchy, ids, layer - 1));
  }
};

const treeOf = (groups: GroupingGroup[], members: Record<string, string[]>): GroupingMembership => ({
  groups,
  membership: new Map(Object.entries(members)),
  character: "structural",
});

describe("skipEmptyRungs (a rung whose Groups hold what the finer rung's do is not a press)", () => {
  it("folds a chain of directories that each hold only the next to one rung, under the outermost id", () => {
    // solo > solo/only > solo/only/deep all hold a and b; docs holds f and g.
    const hierarchy = membershipFoldHierarchy(
      treeOf(
        [group("solo", null, 2), group("solo/only", "solo", 2), group("solo/only/deep", "solo/only", 2), group("docs", null, 2)],
        {
          a: ["solo", "solo/only", "solo/only/deep"],
          b: ["solo", "solo/only", "solo/only/deep"],
          f: ["docs"],
          g: ["docs"],
        }
      )
    );
    expect(hierarchy.rungs).toBe(1);
    expect([...hierarchy.groups.keys()].sort()).toEqual(["docs", "solo"]);
    expect(hierarchy.rungOf("solo")).toBe(1);
    expect(hierarchy.chainOf("a")).toEqual(["solo"]);
    expect(hierarchy.groupAt("a", 1)).toBe("solo");
    expect(hierarchy.parentOf("solo")).toBeNull();
    expect(hierarchy.groups.get("solo")!.members).toEqual(["a", "b"]);
    expectEveryPressChangesTheScene(hierarchy, ["a", "b", "f", "g"]);
  });

  it("drops the top rung when it only repeats the one below, and the children climb to its place", () => {
    // top > top/pkg (the same four nodes) > top/pkg/x (a, b) and top/pkg/y (c, d).
    const hierarchy = membershipFoldHierarchy(
      treeOf(
        [
          group("top", null, 4),
          group("top/pkg", "top", 4),
          group("top/pkg/x", "top/pkg", 2),
          group("top/pkg/y", "top/pkg", 2),
        ],
        {
          a: ["top", "top/pkg", "top/pkg/x"],
          b: ["top", "top/pkg", "top/pkg/x"],
          c: ["top", "top/pkg", "top/pkg/y"],
          d: ["top", "top/pkg", "top/pkg/y"],
        }
      )
    );
    expect(hierarchy.rungs).toBe(2);
    expect(hierarchy.groups.has("top/pkg")).toBe(false);
    expect(hierarchy.rungOf("top")).toBe(2);
    expect(hierarchy.rungOf("top/pkg/x")).toBe(1);
    expect(hierarchy.parentOf("top/pkg/x")).toBe("top");
    expect([...hierarchy.childrenOf("top")].sort()).toEqual(["top/pkg/x", "top/pkg/y"]);
    expect(hierarchy.chainOf("c")).toEqual(["top", "top/pkg/y"]);
    expectEveryPressChangesTheScene(hierarchy, ["a", "b", "c", "d"]);
  });

  it("closes a rung left in the middle: the rungs above it come down by one", () => {
    // all > g (a, b, c) > g/in (the same three) > g/in/deep (a, b), and the same under h with d, e, f.
    const hierarchy = membershipFoldHierarchy(
      treeOf(
        [
          group("all", null, 6),
          group("g", "all", 3),
          group("g/in", "g", 3),
          group("g/in/deep", "g/in", 2),
          group("h", "all", 3),
          group("h/in", "h", 3),
          group("h/in/deep", "h/in", 2),
        ],
        {
          a: ["all", "g", "g/in", "g/in/deep"],
          b: ["all", "g", "g/in", "g/in/deep"],
          c: ["all", "g", "g/in"],
          d: ["all", "h", "h/in", "h/in/deep"],
          e: ["all", "h", "h/in", "h/in/deep"],
          f: ["all", "h", "h/in"],
        }
      )
    );
    expect([...hierarchy.groups.keys()].sort()).toEqual(["all", "g", "g/in/deep", "h", "h/in/deep"]);
    expect(hierarchy.rungs).toBe(3);
    expect(hierarchy.rungOf("g/in/deep")).toBe(1);
    expect(hierarchy.rungOf("g")).toBe(2);
    expect(hierarchy.rungOf("all")).toBe(3);
    expect(hierarchy.parentOf("g/in/deep")).toBe("g");
    expect(hierarchy.parentOf("g")).toBe("all");
    expect(hierarchy.chainOf("c")).toEqual(["all", "g"]);
    expectEveryPressChangesTheScene(hierarchy, ["a", "b", "c", "d", "e", "f"]);
  });

  it("keeps a rung where even one Group holds more than the finer rung's", () => {
    // Rung 2 has t (f, g), which only repeats t/one, and r (a to d), which holds two Groups.
    const membership = treeOf(
      [
        group("t", null, 2),
        group("t/one", "t", 2),
        group("r", null, 4),
        group("r/x", "r", 2),
        group("r/y", "r", 2),
      ],
      {
        f: ["t", "t/one"],
        g: ["t", "t/one"],
        a: ["r", "r/x"],
        b: ["r", "r/x"],
        c: ["r", "r/y"],
        d: ["r", "r/y"],
      }
    );
    const hierarchy = membershipFoldHierarchy(membership);
    expect(hierarchy.rungs).toBe(2);
    expect([...hierarchy.groups.keys()].sort()).toEqual(["r", "r/x", "r/y", "t", "t/one"]);
    expect(skipEmptyRungs(hierarchy)).toBe(hierarchy);
  });

  it("leaves a Louvain tree whose rungs differ as it is", () => {
    const hierarchy = louvainFoldHierarchy({ nodes: NODES, levels: [FINE, TOP] });
    expect(hierarchy.rungs).toBe(2);
    expect(skipEmptyRungs(hierarchy)).toBe(hierarchy);
  });

  it("folds a Louvain level that repeats the one below to one rung, keeping the id the Scene draws", () => {
    const hierarchy = louvainFoldHierarchy({ nodes: NODES, levels: [FINE, FINE] });
    expect(hierarchy.rungs).toBe(1);
    expect([...hierarchy.groups.keys()].sort()).toEqual(["louvain:a1", "louvain:a3", "louvain:b1"]);
    expect(hierarchy.chainOf("a4")).toEqual(["louvain:a3"]);
    expect(hierarchy.groupAt("a4", 1)).toBe("louvain:a3");
    expectEveryPressChangesTheScene(hierarchy, NODES);
  });

  it("has nothing to skip in a single rung or none", () => {
    expect(skipEmptyRungs(NO_FOLD_HIERARCHY)).toBe(NO_FOLD_HIERARCHY);
    const one = louvainFoldHierarchy({ nodes: NODES, levels: [TOP] });
    expect(skipEmptyRungs(one)).toBe(one);
  });
});

describe("a Group's name (what its hub's label reads)", () => {
  it("is the Scene's own name for a Group the Scene draws, and none for a Louvain rung it does not", () => {
    const names = new Map([["louvain:a1", "Around parse.ts"], ["louvain:b1", "Around render.ts"]]);
    const hierarchy = louvainFoldHierarchy({ nodes: NODES, levels: [FINE, TOP] }, names);
    expect(hierarchy.labelOf("louvain:a1")).toBe("Around parse.ts");
    expect(hierarchy.labelOf("louvain@1:a3")).toBeNull();
    expect(hierarchy.labelOf("not-a-group")).toBeNull();
  });

  it("is the name of the Group in the Grouping's own tree", () => {
    const hierarchy = membershipFoldHierarchy(
      treeOf([group("src", null, 2, { label: "Source" }), group("docs", null, 2)], {
        a: ["src"],
        b: ["src"],
        f: ["docs"],
        g: ["docs"],
      })
    );
    expect(hierarchy.labelOf("src")).toBe("Source");
    // `group()` labels each Group with its id.
    expect(hierarchy.labelOf("docs")).toBe("docs");
  });

  it("is handed down by foldHierarchyFor from the membership's Groups", () => {
    const membership: GroupingMembership = {
      groups: [group("louvain:a1", null, 5, { label: "Around parse.ts" })],
      membership: new Map(),
      character: "structural",
    };
    const hierarchy = foldHierarchyFor([{ kind: "algorithm", algorithm: "louvain" }], membership, { nodes: NODES, levels: [FINE, TOP] });
    expect(hierarchy.labelOf("louvain:a1")).toBe("Around parse.ts");
  });

  it("stays with the outer Group when a rung that repeats its child is folded away", () => {
    const names = new Map([["louvain:a1", "Around parse.ts"]]);
    const hierarchy = louvainFoldHierarchy({ nodes: NODES, levels: [FINE, FINE] }, names);
    expect(hierarchy.labelOf("louvain:a1")).toBe("Around parse.ts");
    expect(hierarchy.groups.has("louvain@1:a1")).toBe(false);
  });

  it("makes a renamed Group a different hierarchy, so the plan and the labels refresh", () => {
    const one = louvainFoldHierarchy({ nodes: NODES, levels: [TOP] }, new Map([["louvain:a1", "One"]]));
    const two = louvainFoldHierarchy({ nodes: NODES, levels: [TOP] }, new Map([["louvain:a1", "Two"]]));
    expect(sameFoldHierarchy(one, two)).toBe(false);
    expect(sameFoldHierarchy(one, louvainFoldHierarchy({ nodes: NODES, levels: [TOP] }, new Map([["louvain:a1", "One"]])))).toBe(true);
  });
});
