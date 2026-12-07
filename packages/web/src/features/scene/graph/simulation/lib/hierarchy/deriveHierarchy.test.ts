import { describe, expect, it } from "vitest";

import {
  deriveHierarchy,
  GRAPHIFY_HIERARCHY_CONFIG,
  type Hierarchy,
  type HierarchyConfig,
  type HierarchyLinkInput,
  type HierarchyNodeInput,
} from "./deriveHierarchy";

const node = (
  id: string,
  properties?: Record<string, unknown>,
  label: string = id,
): HierarchyNodeInput => ({ id, label, ...(properties ? { properties } : {}) });

const link = (source: string, target: string, type?: string): HierarchyLinkInput => ({
  source,
  target,
  ...(type ? { type } : {}),
});

/** Follows parent pointers from `id` to the root, failing on a loop. */
const ancestry = (hierarchy: Hierarchy, id: string): string[] => {
  const chain = [id];
  let current = id;
  while (current !== hierarchy.rootId) {
    const parent = hierarchy.parentOf.get(current);
    if (parent === undefined) throw new Error(`${current} has no parent`);
    if (chain.includes(parent)) throw new Error(`loop at ${parent}`);
    chain.push(parent);
    current = parent;
  }
  return chain;
};

const GRAPHIFY: HierarchyConfig = GRAPHIFY_HIERARCHY_CONFIG;

describe("deriveHierarchy: containment first (rule 1)", () => {
  it("a contains or method link makes its source the parent of its target", () => {
    const hierarchy = deriveHierarchy(
      [node("file"), node("klass"), node("method")],
      [link("file", "klass", "contains"), link("klass", "method", "method")],
      { containmentRelations: ["contains", "method"] },
    );

    expect(hierarchy.parentOf.get("klass")).toBe("file");
    expect(hierarchy.parentOf.get("method")).toBe("klass");
  });

  it("with several containment parents, the smallest parent id wins, in any input order", () => {
    const nodes = [node("b-parent"), node("a-parent"), node("c-parent"), node("child")];
    const links = [
      link("c-parent", "child", "contains"),
      link("a-parent", "child", "contains"),
      link("b-parent", "child", "contains"),
    ];
    const config = { containmentRelations: ["contains"] };

    expect(deriveHierarchy(nodes, links, config).parentOf.get("child")).toBe("a-parent");
    expect(
      deriveHierarchy([...nodes].reverse(), [...links].reverse(), config).parentOf.get("child"),
    ).toBe("a-parent");
  });

  it("ignores links whose relation is not a containment relation", () => {
    const hierarchy = deriveHierarchy(
      [node("a", { community: 1 }), node("b", { community: 1 })],
      [link("a", "b", "calls")],
      { containmentRelations: ["contains"], categoryField: "community" },
    );
    expect(hierarchy.parentOf.get("b")).toBe("category:1");
  });
});

describe("deriveHierarchy: path next (rule 2)", () => {
  const nodes = [
    node("x_file", { source_file: "src/ui/x.ts" }, "x.ts"),
    node("x_helper", { source_file: "src/ui/x.ts" }, "helper"),
    node("top_file", { source_file: "main.ts" }, "main.ts"),
    node("orphan_member", { source_file: "src/lib/gone.ts" }, "gone member"),
    node("readme_concept", { source_file: "README.md" }, "a concept"),
  ];
  const hierarchy = deriveHierarchy(nodes, [], GRAPHIFY);

  it("a node whose label is its path's basename is the file node, placed under its folder anchor", () => {
    expect(hierarchy.parentOf.get("x_file")).toBe("folder:src/ui");
  });

  it("a non-file node with no containment parent hangs off its file node", () => {
    expect(hierarchy.parentOf.get("x_helper")).toBe("x_file");
  });

  it("folder anchors chain up the path segments to the root", () => {
    expect(ancestry(hierarchy, "x_file")).toEqual(["x_file", "folder:src/ui", "folder:src", "root"]);
    expect(hierarchy.anchors.get("folder:src/ui")).toMatchObject({ kind: "folder", label: "ui" });
    expect(hierarchy.anchors.get("folder:src")).toMatchObject({ kind: "folder", label: "src" });
    expect(hierarchy.anchors.get("root")).toMatchObject({ kind: "root" });
  });

  it("a top-level file sits directly under the root", () => {
    expect(hierarchy.parentOf.get("top_file")).toBe("root");
  });

  it("a non-file node whose file has no node goes under a file anchor, under its folder", () => {
    expect(hierarchy.parentOf.get("orphan_member")).toBe("file:src/lib/gone.ts");
    expect(hierarchy.parentOf.get("file:src/lib/gone.ts")).toBe("folder:src/lib");
    expect(hierarchy.anchors.get("file:src/lib/gone.ts")).toMatchObject({
      kind: "file",
      label: "gone.ts",
      path: "src/lib/gone.ts",
    });
    // A top-level path's file anchor sits under the root.
    expect(hierarchy.parentOf.get("readme_concept")).toBe("file:README.md");
    expect(hierarchy.parentOf.get("file:README.md")).toBe("root");
  });

  it("members of the same missing file share one file anchor", () => {
    const shared = deriveHierarchy(
      [
        node("concept_a", { source_file: "docs/guide.md" }, "a concept"),
        node("concept_b", { source_file: "docs/guide.md" }, "another concept"),
      ],
      [],
      GRAPHIFY,
    );
    expect(shared.parentOf.get("concept_a")).toBe("file:docs/guide.md");
    expect(shared.parentOf.get("concept_b")).toBe("file:docs/guide.md");
    expect(shared.childrenOf.get("file:docs/guide.md")).toEqual(["concept_a", "concept_b"]);
    expect(shared.depthOf.get("concept_a")).toBe(3);
  });

  it("a file node never gets a file anchor of its own", () => {
    expect([...hierarchy.anchors.keys()].filter((id) => id.startsWith("file:")).sort()).toEqual([
      "file:README.md",
      "file:src/lib/gone.ts",
    ]);
  });

  it("containment still wins over the path", () => {
    const withContainment = deriveHierarchy(
      [...nodes, node("x_class", { source_file: "src/ui/x.ts" }, "X")],
      [link("x_class", "x_helper", "method")],
      GRAPHIFY,
    );
    expect(withContainment.parentOf.get("x_helper")).toBe("x_class");
    expect(withContainment.parentOf.get("x_class")).toBe("x_file");
  });

  it("accepts Windows separators and a leading ./ in paths", () => {
    const windows = deriveHierarchy(
      [node("w", { source_file: ".\\src\\ui\\w.ts" }, "w.ts")],
      [],
      GRAPHIFY,
    );
    expect(windows.parentOf.get("w")).toBe("folder:src/ui");
  });
});

describe("deriveHierarchy: category next (rule 3)", () => {
  it("a node with neither containment nor path goes under category:<value>, under the root", () => {
    const hierarchy = deriveHierarchy(
      [
        node("alpha", { community: 3 }),
        node("beta", { community: 3 }),
        node("gamma", { community: "7" }),
        node("delta", { community: null }),
      ],
      [],
      GRAPHIFY,
    );

    expect(hierarchy.parentOf.get("alpha")).toBe("category:3");
    expect(hierarchy.parentOf.get("beta")).toBe("category:3");
    expect(hierarchy.parentOf.get("gamma")).toBe("category:7");
    expect(hierarchy.parentOf.get("category:3")).toBe("root");
    expect(hierarchy.anchors.get("category:3")).toMatchObject({ kind: "category", label: "3" });
    // A null value (imported datasets pad missing properties with null) is no value.
    expect(hierarchy.parentOf.get("delta")).toBe("root");
    expect(hierarchy.anchors.has("category:null")).toBe(false);
  });
});

describe("deriveHierarchy: Group paths, a Grouping's nesting as a chain of categories (#124)", () => {
  const groupPaths = new Map<string, readonly string[]>([
    ["a", ["G", "G|H"]],
    ["b", ["G", "G|H"]],
    ["c", ["G"]],
    ["e", ["K"]],
  ]);
  const groupLabels = new Map([
    ["G", "services"],
    ["G|H", "EPUB import"],
    ["K", "utils"],
  ]);
  const nodes = [node("a"), node("b"), node("c"), node("d"), node("e")];
  const hierarchy = deriveHierarchy(nodes, [], { groupPaths, groupLabels });
  const anchorLabelled = (label: string) =>
    [...hierarchy.anchors.values()].find((anchor) => anchor.label === label)!;

  it("puts each node under its innermost Group's anchor, each Group under the one it nests in", () => {
    const services = anchorLabelled("services");
    const epub = anchorLabelled("EPUB import");
    expect(services.kind).toBe("category");
    expect(hierarchy.parentOf.get("a")).toBe(epub.id);
    expect(hierarchy.parentOf.get("b")).toBe(epub.id);
    expect(hierarchy.parentOf.get("c")).toBe(services.id);
    expect(hierarchy.parentOf.get(epub.id)).toBe(services.id);
    expect(hierarchy.parentOf.get(services.id)).toBe(hierarchy.rootId);
    expect(hierarchy.parentOf.get(anchorLabelled("utils").id)).toBe(hierarchy.rootId);
  });

  it("leaves a node in no Group to the fallback tree", () => {
    expect(ancestry(hierarchy, "d")).toEqual(["d", hierarchy.rootId]);
  });

  it("keeps two Groups apart even when they share a label", () => {
    const twins = deriveHierarchy([node("x"), node("y")], [], {
      groupPaths: new Map([
        ["x", ["A|same"]],
        ["y", ["B|same"]],
      ]),
      groupLabels: new Map([
        ["A|same", "same"],
        ["B|same", "same"],
      ]),
    });
    expect(twins.parentOf.get("x")).not.toBe(twins.parentOf.get("y"));
  });
});

describe("deriveHierarchy: BFS fallback (rule 4) for data with none of the above", () => {
  // Two components: a star around "hub" plus a tail, and a pair with a degree tie.
  const nodes = ["hub", "a", "b", "c", "d", "tail", "p", "q", "lonely"].map((id) => node(id));
  const links = [
    link("a", "hub"),
    link("hub", "b"),
    link("c", "hub"),
    link("b", "d"),
    link("d", "tail"),
    link("q", "p"),
  ];
  const hierarchy = deriveHierarchy(nodes, links, {});

  it("roots each connected component at its highest-degree node, under the root", () => {
    expect(hierarchy.parentOf.get("hub")).toBe("root");
    expect(hierarchy.parentOf.get("a")).toBe("hub");
    expect(hierarchy.parentOf.get("b")).toBe("hub");
    expect(hierarchy.parentOf.get("c")).toBe("hub");
    expect(hierarchy.parentOf.get("d")).toBe("b");
    expect(hierarchy.parentOf.get("tail")).toBe("d");
  });

  it("breaks a degree tie by id, and puts an isolated node under the root", () => {
    expect(hierarchy.parentOf.get("p")).toBe("root");
    expect(hierarchy.parentOf.get("q")).toBe("p");
    expect(hierarchy.parentOf.get("lonely")).toBe("root");
  });

  it("is the same tree whatever order the nodes and links arrive in", () => {
    const shuffled = deriveHierarchy([...nodes].reverse(), [...links].reverse(), {});
    expect([...shuffled.parentOf.entries()].sort()).toEqual([...hierarchy.parentOf.entries()].sort());
  });
});

describe("deriveHierarchy: cycles (rule 5)", () => {
  it("breaks a containment cycle deterministically and never loops", () => {
    const nodes = [node("a"), node("b"), node("c")];
    const links = [
      link("a", "b", "contains"),
      link("b", "c", "contains"),
      link("c", "a", "contains"),
    ];
    const hierarchy = deriveHierarchy(nodes, links, { containmentRelations: ["contains"] });
    const again = deriveHierarchy([...nodes].reverse(), [...links].reverse(), {
      containmentRelations: ["contains"],
    });

    for (const id of ["a", "b", "c"]) expect(ancestry(hierarchy, id).at(-1)).toBe("root");
    // The smallest id in the cycle loses its containment parent.
    expect(hierarchy.parentOf.get("a")).toBe("root");
    expect(hierarchy.parentOf.get("b")).toBe("a");
    expect(hierarchy.parentOf.get("c")).toBe("b");
    expect([...again.parentOf.entries()].sort()).toEqual([...hierarchy.parentOf.entries()].sort());
  });

  it("a member cut out of a containment loop joins its siblings under their file anchor", () => {
    // No file node for src/g.ts, so "c" sits under file:src/g.ts; "a" and "b" contain each
    // other, and "a" (the smaller id) is cut loose.
    const hierarchy = deriveHierarchy(
      [
        node("a", { source_file: "src/g.ts" }, "alpha"),
        node("b", { source_file: "src/g.ts" }, "beta"),
        node("c", { source_file: "src/g.ts" }, "gamma"),
      ],
      [link("a", "b", "contains"), link("b", "a", "contains")],
      GRAPHIFY,
    );
    expect(hierarchy.parentOf.get("c")).toBe("file:src/g.ts");
    expect(hierarchy.parentOf.get("a")).toBe("file:src/g.ts");
    expect(hierarchy.parentOf.get("b")).toBe("a");
  });

  it("breaks a loop that runs through a file node too", () => {
    // member -> file by path, file -> member by containment.
    const hierarchy = deriveHierarchy(
      [
        node("file", { source_file: "src/f.ts" }, "f.ts"),
        node("member", { source_file: "src/f.ts" }, "member"),
      ],
      [link("member", "file", "contains")],
      GRAPHIFY,
    );
    for (const id of ["file", "member"]) expect(ancestry(hierarchy, id).at(-1)).toBe("root");
  });
});

describe("deriveHierarchy: shape of the result", () => {
  const hierarchy = deriveHierarchy(
    [
      node("f", { source_file: "src/a/f.ts" }, "f.ts"),
      node("m1", { source_file: "src/a/f.ts" }, "m1"),
      node("m2", { source_file: "src/a/f.ts" }, "m2"),
    ],
    [link("f", "m2", "contains")],
    GRAPHIFY,
  );

  it("depth counts from the root at 0 through anchors and nodes", () => {
    expect(hierarchy.depthOf.get("root")).toBe(0);
    expect(hierarchy.depthOf.get("folder:src")).toBe(1);
    expect(hierarchy.depthOf.get("folder:src/a")).toBe(2);
    expect(hierarchy.depthOf.get("f")).toBe(3);
    expect(hierarchy.depthOf.get("m1")).toBe(4);
    expect(hierarchy.depthOf.get("m2")).toBe(4);
  });

  it("childrenOf mirrors parentOf, children sorted by id", () => {
    expect(hierarchy.childrenOf.get("f")).toEqual(["m1", "m2"]);
    expect(hierarchy.childrenOf.get("root")).toEqual(["folder:src"]);
    for (const [child, parent] of hierarchy.parentOf) {
      expect(hierarchy.childrenOf.get(parent)).toContain(child);
    }
  });

  it("an anchor never takes a real node's id", () => {
    const clash = deriveHierarchy(
      [node("root"), node("folder:src"), node("x", { source_file: "src/x.ts" }, "x.ts")],
      [],
      GRAPHIFY,
    );
    expect(clash.anchors.has(clash.rootId)).toBe(true);
    expect(clash.rootId).not.toBe("root");
    const folder = clash.parentOf.get("x")!;
    expect(clash.anchors.get(folder)).toMatchObject({ kind: "folder", path: "src" });
    expect(folder).not.toBe("folder:src");
    expect(clash.parentOf.get("root")).toBe(clash.rootId);

    const fileClash = deriveHierarchy(
      [node("file:src/y.ts"), node("member", { source_file: "src/y.ts" }, "member")],
      [],
      GRAPHIFY,
    );
    const fileAnchor = fileClash.parentOf.get("member")!;
    expect(fileAnchor).not.toBe("file:src/y.ts");
    expect(fileClash.anchors.get(fileAnchor)).toMatchObject({ kind: "file", path: "src/y.ts" });
  });
});

describe("deriveHierarchy with no config (#119)", () => {
  it("applies no dataset's conventions: Graphify-shaped data gets a plain tree of its links", () => {
    const hierarchy = deriveHierarchy(
      [node("f", { source_file: "src/f.ts", community: 1 }, "f.ts"), node("m", { source_file: "src/f.ts" }, "m")],
      [link("f", "m", "contains")],
    );
    // No folder anchors and no containment: the BFS tree roots the component at f.
    expect([...hierarchy.anchors.values()].map((anchor) => anchor.kind)).toEqual(["root"]);
    expect(hierarchy.parentOf.get("f")).toBe(hierarchy.rootId);
    expect(hierarchy.parentOf.get("m")).toBe("f");
    expect(deriveHierarchy([node("f")], [], {}).parentOf).toEqual(deriveHierarchy([node("f")], []).parentOf);
  });
});
