// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// Lives outside `src/` so core's `tsc` build never sees the vitest import.
import { readFileSync } from "node:fs";

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { parseNodeLink } from "../../../src/graph/adapters/nodeLink";
import { readGraphFiles } from "../../../src/graph/adapters/readyMappings";
import {
  BLUEPRINT_NO_NAME,
  inferBlueprint,
  type Blueprint,
  type BlueprintGraph,
  type BlueprintNode,
  type FieldProfile,
} from "../../../src/graph/blueprint/inferBlueprint";

const fixture = JSON.parse(
  readFileSync(
    new URL("../../fixtures/graphify-obsidian-library-linker.json", import.meta.url),
    "utf8",
  ),
) as { nodes: Array<Record<string, unknown>>; links: Array<Record<string, unknown>> };

const node = (
  id: string,
  kind: string | null,
  fields: Record<string, unknown> = {},
): BlueprintNode => ({ id, kind, fields: { id, ...fields } });

const link = (source: string, target: string, relation: string | null = "rel") => ({
  source,
  target,
  relation,
});

const relationOf = (blueprint: Blueprint, name: string) => {
  const relation = blueprint.relations.find((entry) => entry.name === name);
  if (!relation) throw new Error(`no relation ${name}`);
  return relation;
};

const fieldOf = (fields: readonly FieldProfile[], name: string): FieldProfile => {
  const field = fields.find((entry) => entry.name === name);
  if (!field) throw new Error(`no field ${name}`);
  return field;
};

const kindFields = (blueprint: Blueprint, kind: string) => {
  const entry = blueprint.kinds.find((candidate) => candidate.name === kind);
  if (!entry) throw new Error(`no kind ${kind}`);
  return entry.fields;
};

/** The sample as the adapter-agnostic input, with no hints: what structure alone says. */
const sampleWithoutHints = (): BlueprintGraph => ({
  nodes: fixture.nodes.map((record) => ({
    id: String(record.id),
    kind: typeof record.file_type === "string" ? record.file_type : null,
    fields: record,
  })),
  links: fixture.links.map((record) => ({
    source: String(record.source),
    target: String(record.target),
    relation: typeof record.relation === "string" ? record.relation : null,
  })),
});

describe("the Blueprint of the Graphify sample (obsidian-library-linker)", () => {
  // Read as a drop reads it: with Graphify's ready mapping (#141).
  const { blueprint, stats } = readGraphFiles([{ name: "graph.json", json: fixture }]).result;

  it("has four kinds whose counts sum to every node", () => {
    expect(blueprint.kinds.map((kind) => [kind.name, kind.count])).toEqual([
      ["code", 351],
      ["concept", 30],
      ["rationale", 10],
      ["document", 2],
    ]);
    expect(blueprint.kinds.reduce((sum, kind) => sum + kind.count, 0)).toBe(393);
  });

  it("has nine relations, most links first", () => {
    expect(blueprint.relations.map((relation) => [relation.name, relation.count])).toEqual([
      ["calls", 195],
      ["method", 135],
      ["contains", 98],
      ["references", 43],
      ["imports_from", 18],
      ["conceptually_related_to", 10],
      ["semantically_similar_to", 7],
      ["shares_data_with", 5],
      ["implements", 4],
    ]);
  });

  it("counts relations in the import stats too", () => {
    expect(stats.relationCounts).toEqual({
      calls: 195,
      method: 135,
      contains: 98,
      references: 43,
      imports_from: 18,
      conceptually_related_to: 10,
      semantically_similar_to: 7,
      shares_data_with: 5,
      implements: 4,
    });
  });

  it("reads contains and method as containment, and calls as a dependency", () => {
    expect(relationOf(blueprint, "contains")).toMatchObject({
      character: "containment",
      parentEnd: "source",
      directed: true,
    });
    expect(relationOf(blueprint, "method")).toMatchObject({
      character: "containment",
      parentEnd: "source",
      directed: true,
    });
    expect(relationOf(blueprint, "calls")).toMatchObject({
      character: "dependency",
      directed: true,
    });
  });

  it("reads the similarity relations by their names", () => {
    expect(relationOf(blueprint, "semantically_similar_to")).toMatchObject({
      character: "similarity",
      directed: false,
    });
    expect(relationOf(blueprint, "conceptually_related_to").character).toBe("similarity");
  });

  it("lists what kinds each relation connects, with counts", () => {
    expect(relationOf(blueprint, "contains").pairs).toEqual([
      { from: "code", to: "code", count: 98 },
    ]);
    const references = relationOf(blueprint, "references").pairs;
    expect(references.reduce((sum, pair) => sum + pair.count, 0)).toBe(43);
    expect(references[0]).toEqual({ from: "code", to: "code", count: 11 });
    expect(references).toContainEqual({ from: "document", to: "concept", count: 4 });
  });

  it("merges both ways round for a relation without direction", () => {
    // Stored as rationale->concept (2) and concept->concept (3), code->code (2),
    // rationale->rationale (2), concept->code (1): one pair per unordered kind couple.
    expect(relationOf(blueprint, "conceptually_related_to").pairs).toEqual([
      { from: "concept", to: "concept", count: 3 },
      { from: "code", to: "code", count: 2 },
      { from: "concept", to: "rationale", count: 2 },
      { from: "rationale", to: "rationale", count: 2 },
      { from: "code", to: "concept", count: 1 },
    ]);
  });

  it("profiles the fields: community is a category and source_file a path", () => {
    expect(fieldOf(blueprint.fields, "community").role).toBe("category");
    expect(fieldOf(blueprint.fields, "source_file").role).toBe("path");
    expect(fieldOf(blueprint.fields, "id").role).toBe("id");
    expect(fieldOf(blueprint.fields, "label").role).toBe("label");
    expect(fieldOf(blueprint.fields, "file_type")).toMatchObject({
      role: "category",
      type: "string",
      distinct: 4,
      nullRate: 0,
    });
    expect(fieldOf(blueprint.fields, "community")).toMatchObject({ type: "number", distinct: 73 });
    expect(blueprint.fields.map((field) => field.name)).toEqual([
      "community",
      "community_name",
      "file_type",
      "id",
      "label",
      "source_file",
      "source_location",
    ]);
  });

  it("profiles each kind's own fields", () => {
    const code = kindFields(blueprint, "code");
    expect(fieldOf(code, "source_file").role).toBe("path");
    expect(fieldOf(code, "community_name").nullRate).toBeCloseTo(47 / 351, 10);
    // Documents carry no source_location at all.
    expect(kindFields(blueprint, "document").map((field) => field.name)).not.toContain(
      "source_location",
    );
  });

  it("states no kind hierarchy: the file has none", () => {
    expect(blueprint.kindHierarchy).toBeUndefined();
  });

  it("is plain JSON and the same on every run", () => {
    expect(JSON.parse(JSON.stringify(blueprint))).toEqual(blueprint);
    expect(readGraphFiles([{ name: "graph.json", json: fixture }]).result.blueprint).toEqual(blueprint);
  });
});

describe("the same sample with no adapter hints (structure alone)", () => {
  const blueprint = inferBlueprint(sampleWithoutHints());

  it("still reads source_file as a path", () => {
    expect(fieldOf(blueprint.fields, "source_file").role).toBe("path");
  });

  it("reads method as a dependency: two classes share a method, so it is not a tree", () => {
    expect(relationOf(blueprint, "method").character).toBe("dependency");
    expect(relationOf(blueprint, "contains").character).toBe("containment");
  });

  it("does not call community a category: 73 values is past the 40 cap", () => {
    expect(fieldOf(blueprint.fields, "community").role).toBe("number");
  });
});

describe("relation character", () => {
  const tree: BlueprintGraph = {
    nodes: ["root", "a", "b", "c", "d"].map((id) => node(id, "folder")),
    links: [link("root", "a"), link("root", "b"), link("a", "c"), link("a", "d")],
  };

  it("reads a tree as containment", () => {
    expect(relationOf(inferBlueprint(tree), "rel")).toMatchObject({
      character: "containment",
      parentEnd: "source",
      directed: true,
      count: 4,
    });
  });

  it("reads a node with two parents as a dependency", () => {
    const graph = { ...tree, links: [...tree.links, link("b", "c")] };
    expect(relationOf(inferBlueprint(graph), "rel").character).toBe("dependency");
  });

  it("reads a cycle as a dependency even when every node has one parent", () => {
    const graph: BlueprintGraph = {
      nodes: ["a", "b", "c"].map((id) => node(id, "step")),
      links: [link("a", "b"), link("b", "c"), link("c", "a")],
    };
    expect(relationOf(inferBlueprint(graph), "rel").character).toBe("dependency");
  });

  it("reads a self-loop as a dependency, not containment", () => {
    const graph: BlueprintGraph = {
      nodes: [node("a", "x"), node("b", "x")],
      links: [link("a", "a"), link("a", "b")],
    };
    expect(relationOf(inferBlueprint(graph), "rel").character).toBe("dependency");
  });

  it("reads a relation whose links mostly come back as a similarity", () => {
    // 4 of 5 links have their reverse: 80%.
    const graph: BlueprintGraph = {
      nodes: ["a", "b", "c", "d"].map((id) => node(id, "person")),
      links: [link("a", "b"), link("b", "a"), link("b", "c"), link("c", "b"), link("c", "d")],
    };
    expect(relationOf(inferBlueprint(graph), "rel")).toMatchObject({
      character: "similarity",
      directed: false,
    });
  });

  it("keeps a relation under 70% reversed as a dependency", () => {
    // 2 of 3 links reversed (67%), and b has two incoming links.
    const graph: BlueprintGraph = {
      nodes: ["a", "b", "c"].map((id) => node(id, "person")),
      links: [link("a", "b"), link("b", "a"), link("c", "b")],
    };
    expect(relationOf(inferBlueprint(graph), "rel").character).toBe("dependency");
  });

  it("reads similar, related and like in a name as a similarity", () => {
    const graph: BlueprintGraph = {
      nodes: ["a", "b", "c", "d"].map((id) => node(id, "x")),
      links: [
        link("a", "b", "similar_to"),
        link("a", "c", "relatedTo"),
        link("a", "d", "looks-like"),
        link("b", "c", "likes"),
        link("b", "d", "unrelated"),
      ],
    };
    const blueprint = inferBlueprint(graph);
    expect(relationOf(blueprint, "similar_to").character).toBe("similarity");
    expect(relationOf(blueprint, "relatedTo").character).toBe("similarity");
    expect(relationOf(blueprint, "looks-like").character).toBe("similarity");
    // Whole words only: "likes" and "unrelated" are not hints.
    expect(relationOf(blueprint, "likes").character).toBe("containment");
    expect(relationOf(blueprint, "unrelated").character).toBe("containment");
  });

  it("lets the adapter's hint win over the data", () => {
    const graph = { ...tree, links: [...tree.links, link("b", "c")] };
    const blueprint = inferBlueprint(graph, { relationCharacters: { rel: "containment" } });
    expect(relationOf(blueprint, "rel")).toMatchObject({
      character: "containment",
      directed: true,
    });
  });

  it("leaves a relation unknown when the file says links have no direction", () => {
    const blueprint = inferBlueprint(tree, { linkDirection: "arbitrary" });
    expect(relationOf(blueprint, "rel")).toMatchObject({ character: "unknown", directed: false });
  });

  it("still trusts names and hints when links have no direction", () => {
    const graph: BlueprintGraph = {
      nodes: ["a", "b", "c"].map((id) => node(id, "x")),
      links: [link("a", "b", "similar_to"), link("a", "c", "contains")],
    };
    const blueprint = inferBlueprint(graph, {
      linkDirection: "arbitrary",
      relationCharacters: { contains: "containment" },
    });
    expect(relationOf(blueprint, "similar_to").character).toBe("similarity");
    expect(relationOf(blueprint, "contains").character).toBe("containment");
  });

  it("lists kind pairs one way round for a directed relation", () => {
    const graph: BlueprintGraph = {
      nodes: [node("f", "file"), node("c", "class"), node("m", "method")],
      links: [link("f", "c", "contains"), link("c", "m", "contains")],
    };
    expect(relationOf(inferBlueprint(graph), "contains").pairs).toEqual([
      { from: "class", to: "method", count: 1 },
      { from: "file", to: "class", count: 1 },
    ]);
  });

  it("names links without a relation with the empty name", () => {
    const graph: BlueprintGraph = {
      nodes: [node("a", "x"), node("b", "x")],
      links: [link("a", "b", null)],
    };
    expect(inferBlueprint(graph).relations.map((relation) => relation.name)).toEqual([
      BLUEPRINT_NO_NAME,
    ]);
  });

  it("skips links whose ends are not nodes", () => {
    const graph: BlueprintGraph = {
      nodes: [node("a", "x"), node("b", "x")],
      links: [link("a", "b"), link("a", "missing")],
    };
    expect(relationOf(inferBlueprint(graph), "rel").count).toBe(1);
  });
});

/**
 * A small company: every employee but the CEO points at their manager. Ids are numbers, as a
 * CSV export or a NetworkX file would have them.
 */
const MANAGERS: Record<string, string | null> = {
  "1": null,
  "2": "1",
  "3": "1",
  "4": "2",
  "5": "2",
  "6": "2",
  "7": "3",
  "8": "3",
  "9": "4",
  "10": "4",
  "11": "7",
  "12": "7",
  "13": "7",
};
const employees: BlueprintGraph = {
  nodes: Object.entries(MANAGERS).map(([id, manager], index) =>
    node(id, "employee", {
      id: Number(id),
      name: `Employee ${id}`,
      manager_id: manager === null ? null : Number(manager),
      // 1 to 5, never the employee's own id: every value is some other node's id.
      department: ((index + 2) % 5) + 1,
    }),
  ),
  links: Object.entries(MANAGERS)
    .filter((entry): entry is [string, string] => entry[1] !== null)
    .map(([id, manager]) => link(id, manager, "manager_id")),
};

describe("containment with the parent at the target end", () => {
  it("reads links from each employee to their manager as containment, parent at the target", () => {
    expect(relationOf(inferBlueprint(employees), "manager_id")).toMatchObject({
      character: "containment",
      parentEnd: "target",
      directed: true,
      count: 12,
      pairs: [{ from: "employee", to: "employee", count: 12 }],
    });
  });

  it("keeps a many-to-one relation with a cycle a dependency", () => {
    const graph: BlueprintGraph = {
      nodes: ["a", "b", "c", "d"].map((id) => node(id, "x")),
      links: [link("a", "b"), link("b", "c"), link("c", "a"), link("d", "a")],
    };
    const relation = relationOf(inferBlueprint(graph), "rel");
    expect(relation.character).toBe("dependency");
    expect(relation).not.toHaveProperty("parentEnd");
  });

  it("puts the parent at the source for a one-to-one relation, unless a hint says so", () => {
    const graph: BlueprintGraph = {
      nodes: ["a", "b", "c", "d"].map((id) => node(id, "x")),
      links: [link("a", "b"), link("c", "d")],
    };
    expect(relationOf(inferBlueprint(graph), "rel")).toMatchObject({
      character: "containment",
      parentEnd: "source",
    });
    const hinted = inferBlueprint(graph, { parentEnds: { rel: "target" } });
    expect(relationOf(hinted, "rel")).toMatchObject({
      character: "containment",
      parentEnd: "target",
    });
  });

  it("finds the parent end from the data when a hint only says containment", () => {
    const blueprint = inferBlueprint(employees, {
      relationCharacters: { manager_id: "containment" },
    });
    expect(relationOf(blueprint, "manager_id")).toMatchObject({ parentEnd: "target" });
  });

  it("puts the parent at the source when a hinted containment is not a tree either way", () => {
    const graph: BlueprintGraph = {
      nodes: ["a", "b", "c"].map((id) => node(id, "x")),
      links: [link("a", "b"), link("a", "c"), link("c", "b")],
    };
    const blueprint = inferBlueprint(graph, { relationCharacters: { rel: "containment" } });
    expect(relationOf(blueprint, "rel")).toMatchObject({
      character: "containment",
      parentEnd: "source",
    });
  });
});

describe("references when node ids are numbers", () => {
  it("reads manager_id as a reference to employees", () => {
    expect(fieldOf(inferBlueprint(employees).fields, "manager_id")).toMatchObject({
      role: "reference",
      references: "employee",
    });
  });

  it("reads department 1 to 5 as a category, not a reference, though 1 to 5 are ids", () => {
    const blueprint = inferBlueprint(employees);
    expect(fieldOf(blueprint.fields, "department")).toMatchObject({
      role: "category",
      distinct: 5,
    });
    expect(fieldOf(kindFields(blueprint, "employee"), "department").role).toBe("category");
  });

  it("takes a name that says reference, or more than 40 values", () => {
    const nodes = Array.from({ length: 60 }, (_, index) =>
      node(String(index), "item", {
        parent: index % 3,
        reports_to: index % 4,
        sourceNode: index % 6,
        refs: [index % 2],
        bucket: index % 5,
        peer: (index + 1) % 60,
      }),
    );
    const fields = inferBlueprint({ nodes, links: [] }).fields;
    for (const name of ["parent", "reports_to", "sourceNode", "refs", "peer"]) {
      expect(fieldOf(fields, name).role).toBe("reference");
    }
    expect(fieldOf(fields, "bucket").role).toBe("category");
  });

  it("does not hold words like total or photo to be reference names", () => {
    const nodes = Array.from({ length: 20 }, (_, index) =>
      node(String(index), "item", { total: index % 3, photo: index % 4 }),
    );
    const fields = inferBlueprint({ nodes, links: [] }).fields;
    expect(fieldOf(fields, "total").role).toBe("category");
    expect(fieldOf(fields, "photo").role).toBe("category");
  });
});

describe("references when ids mix numbers and names", () => {
  // The employees plus one site whose id is a name, not a number.
  const withSite = (graph: BlueprintGraph): BlueprintGraph => ({
    nodes: [
      ...graph.nodes.map((entry) => ({
        ...entry,
        fields: { ...entry.fields, site: "hq", level: Number(entry.id) % 2 ? "senior" : "junior" },
      })),
      node("hq", "site", { name: "Head office" }),
    ],
    links: graph.links,
  });
  const mixed = inferBlueprint(withSite(employees));

  it("drops the numeric-id rule: department's id-like numbers read as a reference", () => {
    expect(fieldOf(mixed.fields, "department")).toMatchObject({
      role: "reference",
      references: "employee",
    });
    // The same field with only numeric ids stays a category (the rule applies).
    expect(fieldOf(inferBlueprint(employees).fields, "department").role).toBe("category");
  });

  it("still reads references by number and by name", () => {
    expect(fieldOf(mixed.fields, "manager_id")).toMatchObject({
      role: "reference",
      references: "employee",
    });
    expect(fieldOf(mixed.fields, "site")).toMatchObject({ role: "reference", references: "site" });
  });

  it("still reads a field that matches no id as a category", () => {
    expect(fieldOf(mixed.fields, "level")).toMatchObject({ role: "category", distinct: 2 });
  });

  it("still reads employee to manager as containment with the parent at the target", () => {
    expect(relationOf(mixed, "manager_id")).toMatchObject({
      character: "containment",
      parentEnd: "target",
    });
  });
});

describe("empty graphs", () => {
  it("gives an empty Blueprint for no nodes", () => {
    const blueprint = inferBlueprint({ nodes: [], links: [] });
    expect(blueprint).toEqual({ kinds: [], relations: [], fields: [] });
    expect(JSON.parse(JSON.stringify(blueprint))).toEqual(blueprint);
  });

  it("gives kinds and fields but no relations for nodes without links", () => {
    const blueprint = inferBlueprint({
      nodes: [node("a", "x", { name: "A" }), node("b", "y", { name: "B" })],
      links: [],
    });
    expect(blueprint.relations).toEqual([]);
    expect(blueprint.kinds.map((kind) => [kind.name, kind.count])).toEqual([
      ["x", 1],
      ["y", 1],
    ]);
    expect(blueprint.fields.map((field) => [field.name, field.role])).toEqual([
      ["id", "id"],
      ["name", "label"],
    ]);
    expect(JSON.parse(JSON.stringify(blueprint))).toEqual(blueprint);
  });

  it("gives no relations when every link points outside the graph", () => {
    const blueprint = inferBlueprint({
      nodes: [node("a", "x")],
      links: [link("a", "gone"), link("gone", "a")],
    });
    expect(blueprint.relations).toEqual([]);
  });

  it("gives an empty Blueprint for an empty node-link file", () => {
    expect(parseNodeLink({ nodes: [], links: [] }).blueprint).toEqual({
      kinds: [],
      relations: [],
      fields: [],
    });
  });
});

describe("kinds", () => {
  it("groups nodes without a kind under the empty name, most nodes first", () => {
    const blueprint = inferBlueprint({
      nodes: [node("a", "person"), node("b", null), node("c", "person"), node("d", "")],
      links: [link("a", "b")],
    });
    expect(blueprint.kinds.map((kind) => [kind.name, kind.count])).toEqual([
      [BLUEPRINT_NO_NAME, 2],
      ["person", 2],
    ]);
    expect(relationOf(blueprint, "rel").pairs).toEqual([
      { from: "person", to: BLUEPRINT_NO_NAME, count: 1 },
    ]);
  });

  it("keeps a kind hierarchy only when one is stated", () => {
    const graph = { nodes: [node("a", "cat"), node("b", "animal")], links: [] };
    expect(inferBlueprint(graph).kindHierarchy).toBeUndefined();
    const stated = inferBlueprint(graph, {
      kindHierarchy: [
        { kind: "cat", parent: "mammal" },
        { kind: "animal", parent: "organism" },
        { kind: "cat", parent: "mammal" },
      ],
    });
    expect(stated.kindHierarchy).toEqual([
      { kind: "animal", parent: "organism" },
      { kind: "cat", parent: "mammal" },
    ]);
  });
});

describe("field roles", () => {
  // A JSON export of a file tree: folders and files, each file pointing at its folder.
  const folders = ["src", "src/lib", "docs"].map((path, index) =>
    node(`folder-${index}`, "folder", { name: path.split("/").pop(), path }),
  );
  const files = Array.from({ length: 30 }, (_, index) => {
    const folder = folders[index % 2]!;
    return node(`file-${index}`, "file", {
      key: `file-${index}`,
      name: `file ${index}`,
      parentId: folder.id,
      status: ["draft", "review", "done"][index % 3],
      size: 1000 + index * 37,
      path: `${String(folder.fields.path)}/file-${index}.ts`,
      description: `A long description of file number ${index}, written out in full.`,
      homepage: `https://example.org/files/${index}`,
      dependsOn: index > 0 ? [`file-${index - 1}`] : [],
      meta: { index },
      archived: index < 15 ? null : index % 2 === 0,
      never: null,
    });
  });
  const blueprint = inferBlueprint({ nodes: [...folders, ...files], links: [] });
  const file = kindFields(blueprint, "file");

  it("reads a field equal to the node's own id as the id", () => {
    expect(fieldOf(file, "key").role).toBe("id");
    expect(fieldOf(file, "id").role).toBe("id");
  });

  it("reads a field whose values are other nodes' ids as a reference to their kind", () => {
    expect(fieldOf(file, "parentId")).toMatchObject({
      role: "reference",
      references: "folder",
      type: "string",
      distinct: 2,
    });
  });

  it("reads a list of other nodes' ids as a reference too", () => {
    expect(fieldOf(file, "dependsOn")).toMatchObject({
      role: "reference",
      references: "file",
      type: "array",
    });
  });

  it("reads name as the label", () => {
    expect(fieldOf(file, "name").role).toBe("label");
  });

  it("reads a few repeated values as a category", () => {
    expect(fieldOf(file, "status")).toMatchObject({ role: "category", distinct: 3 });
  });

  it("reads slash-separated strings that share a start as a path", () => {
    expect(fieldOf(file, "path").role).toBe("path");
    expect(fieldOf(blueprint.fields, "path").role).toBe("path");
  });

  it("does not read web addresses as a path", () => {
    expect(fieldOf(file, "homepage").role).not.toBe("path");
  });

  it("reads long free text as text and many numbers as a number", () => {
    expect(fieldOf(file, "description").role).toBe("text");
    expect(fieldOf(file, "size")).toMatchObject({ role: "number", type: "number", distinct: 30 });
  });

  it("reads anything else as other", () => {
    expect(fieldOf(file, "meta")).toMatchObject({ role: "other", type: "object" });
  });

  it("measures how often a field is empty", () => {
    expect(fieldOf(file, "archived")).toMatchObject({ type: "boolean", nullRate: 0.5 });
    // Across the whole dataset, folders never carry parentId.
    expect(fieldOf(blueprint.fields, "parentId").nullRate).toBeCloseTo(3 / 33, 10);
  });

  it("leaves out a field that never has a value", () => {
    expect(file.map((field) => field.name)).not.toContain("never");
  });

  it("lists fields by name", () => {
    const names = file.map((field) => field.name);
    expect(names).toEqual([...names].sort());
  });

  it("leaves a node's own id out of the reference count, in a list or on its own", () => {
    const nodes = Array.from({ length: 10 }, (_, index) =>
      node(`n${index}`, "x", {
        // Each lists itself and the next node: half the items are the node itself.
        dependsOn: [`n${index}`, `n${(index + 1) % 10}`],
        // Three roots point at themselves, as some tree exports mark a root; 7 of 10 at others.
        parentId: index < 3 ? `n${index}` : `n${index % 3}`,
      }),
    );
    const fields = inferBlueprint({ nodes, links: [] }).fields;
    expect(fieldOf(fields, "dependsOn")).toMatchObject({ role: "reference", references: "x" });
    expect(fieldOf(fields, "parentId")).toMatchObject({ role: "reference", references: "x" });
  });

  it("needs 80% of a field's values to match ids before calling it a reference", () => {
    const nodes = Array.from({ length: 10 }, (_, index) =>
      node(`n${index}`, "x", {
        // n0..n7 point at a node (80%), n8 and n9 at nothing.
        eighty: index < 8 ? `n${(index + 1) % 10}` : `nowhere-${index}`,
        // Only 7 of 10 point at a node (70%).
        seventy: index < 7 ? `n${(index + 1) % 10}` : `nowhere-${index}`,
      }),
    );
    const fields = inferBlueprint({ nodes, links: [] }).fields;
    expect(fieldOf(fields, "eighty").role).toBe("reference");
    expect(fieldOf(fields, "seventy").role).not.toBe("reference");
  });

  it("lets a hint name a field's role", () => {
    const hinted = inferBlueprint(
      { nodes: [...folders, ...files], links: [] },
      { fieldRoles: { size: "category", status: "text" } },
    );
    expect(fieldOf(hinted.fields, "size").role).toBe("category");
    expect(fieldOf(kindFields(hinted, "file"), "status").role).toBe("text");
  });

  it("picks the most common type when values are mixed", () => {
    const fields = inferBlueprint({
      nodes: [
        node("a", "x", { mixed: 1 }),
        node("b", "x", { mixed: 2 }),
        node("c", "x", { mixed: "three" }),
      ],
      links: [],
    }).fields;
    expect(fieldOf(fields, "mixed").type).toBe("number");
  });
});

describe("cost", () => {
  it("infers a 5k-node, 15k-link graph in under 50 ms", () => {
    const kinds = ["module", "class", "function", "test", "doc"];
    const nodes = Array.from({ length: 5000 }, (_, index) =>
      node(`n${index}`, kinds[index % kinds.length]!, {
        label: `Node ${index}`,
        community: index % 37,
        source_file: `src/pkg${index % 20}/file${index % 400}.ts`,
        source_location: `L${index % 300}`,
        parent: index > 0 ? `n${Math.floor((index - 1) / 4)}` : null,
        weight: index * 0.5,
      }),
    );
    const relations = ["contains", "calls", "imports", "similar_to", "references"];
    const links = Array.from({ length: 15000 }, (_, index) => {
      const relation = relations[index % relations.length]!;
      const target = (index % 4999) + 1;
      const source =
        relation === "contains" ? Math.floor((target - 1) / 4) : (index * 7919) % 5000;
      return link(`n${source}`, `n${target}`, relation);
    });
    const graph = { nodes, links };
    const samples: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const started = performance.now();
      inferBlueprint(graph);
      samples.push(performance.now() - started);
    }
    console.info(`inferBlueprint 5k/15k: ${samples.map((ms) => ms.toFixed(1)).join(", ")} ms`);
    // The best run, as the simulation's perf gates take theirs: the first carries the JIT's
    // warm-up, and on a shared CI runner it landed at 50.7 ms on code that had not changed.
    expect(Math.min(...samples)).toBeLessThan(50);
  });
});
