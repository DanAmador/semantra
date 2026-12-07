// Runs from source, before the core build: `cd packages/web && npx vitest run --root ../core`.
// Lives outside `src/` so core's `tsc` build never sees the vitest import.

// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { applyMapping, inferMapping, parseGraphFiles, type GraphFile } from "../../../src/graph/adapters/graphFiles";

/**
 * Kind-first inference (#142): kinds from a type field, and containment from nested children and
 * parent pointers. Every file here is made up.
 */

const file = (json: unknown, name = "data.json"): GraphFile[] => [{ name, json }];

const pairsOf = (links: readonly { source: string; target: string; type?: string | null }[]) =>
  links.map((link) => `${link.source} -${link.type}-> ${link.target}`).sort();

const people = () =>
  file({
    nodes: [
      { id: "p1", type: "person", name: "Ada Lovelace", employer: "c1" },
      { id: "p2", type: "person", name: "Charles Babbage", employer: "c1" },
      { id: "p3", type: "person", name: "Grace Hopper", employer: "c2" },
      { id: "c1", type: "company", name: "Analytical Engines" },
      { id: "c2", type: "company", name: "Navy Computing" },
    ],
  });

describe("kinds from a type field", () => {
  it("splits one nodes list into a kind per type, named as the field says", () => {
    const mapping = inferMapping(people());
    expect(mapping.kinds.map((kind) => kind.name).sort()).toEqual(["company", "person"]);
    const person = mapping.kinds.find((kind) => kind.name === "person")!;
    expect(person.collections).toEqual([
      { file: 0, key: "nodes", id: { from: "field", field: "id" }, where: { field: "type", value: "person" } },
    ]);
  });

  it("reads each record under its kind, and a text id pointing at another kind as a relation", () => {
    const { payload, blueprint } = parseGraphFiles(people());
    expect(Object.fromEntries(payload.nodes.map((node) => [node.id, node.type]))).toEqual({
      p1: "person",
      p2: "person",
      p3: "person",
      c1: "company",
      c2: "company",
    });
    expect(pairsOf(payload.links)).toEqual(["p1 -employer-> c1", "p2 -employer-> c1", "p3 -employer-> c2"]);
    expect(blueprint.kinds.map((kind) => [kind.name, kind.count]).sort()).toEqual([
      ["company", 2],
      ["person", 3],
    ]);
    // The kind says it; the type field is not repeated on every node.
    expect(payload.nodes[0]!.properties).not.toHaveProperty("type");
  });

  it("keeps one kind when every record has the same type, or the type differs on each", () => {
    const same = file({ items: [{ id: "a", type: "x" }, { id: "b", type: "x" }, { id: "c", type: "x" }] });
    expect(inferMapping(same).kinds.map((kind) => kind.name)).toEqual(["Item"]);
    const unique = file({ items: [{ id: "a", type: "x" }, { id: "b", type: "y" }, { id: "c", type: "z" }] });
    expect(inferMapping(unique).kinds.map((kind) => kind.name)).toEqual(["Item"]);
  });
});

const outline = () =>
  file({
    sections: [
      {
        id: "intro",
        title: "Introduction",
        children: [
          { id: "why", title: "Why graphs", children: [{ id: "history", title: "A short history" }] },
          { id: "how", title: "How to read this" },
        ],
      },
      { id: "outro", title: "Conclusion", children: [] },
    ],
  });

describe("containment from nested children", () => {
  it("reads records nested in records as records of the collection, each list as contains", () => {
    const mapping = inferMapping(outline());
    expect(mapping.kinds).toEqual([
      {
        name: "Section",
        collections: [{ file: 0, key: "sections", id: { from: "field", field: "id" }, nested: "children" }],
      },
    ]);
    expect(mapping.relations).toEqual([{ kind: "Section", field: "children", target: "Section", name: "contains" }]);
    expect(mapping.containment).toEqual(["contains"]);
  });

  it("gives every nested record its node, linked parent to child, with no copy of the list", () => {
    const { payload, blueprint } = parseGraphFiles(outline());
    expect(payload.nodes.map((node) => node.id)).toEqual(["intro", "why", "history", "how", "outro"]);
    expect(pairsOf(payload.links)).toEqual(["intro -contains-> how", "intro -contains-> why", "why -contains-> history"]);
    for (const node of payload.nodes) expect(node.properties).not.toHaveProperty("children");
    const contains = blueprint.relations.find((relation) => relation.name === "contains");
    expect(contains).toMatchObject({ character: "containment", parentEnd: "source" });
  });

  it("splits nested records by their type too", () => {
    const org = file({
      units: [
        {
          id: "acme",
          type: "company",
          children: [
            { id: "eng", type: "team", children: [{ id: "ada", type: "person" }, { id: "bob", type: "person" }] },
            { id: "ops", type: "team", children: [{ id: "cy", type: "person" }] },
          ],
        },
      ],
    });
    const { payload } = parseGraphFiles(org);
    expect(payload.nodes.map((node) => `${node.id}:${node.type}`).sort()).toEqual([
      "acme:company",
      "ada:person",
      "bob:person",
      "cy:person",
      "eng:team",
      "ops:team",
    ]);
    expect(pairsOf(payload.links)).toEqual([
      "acme -contains-> eng",
      "acme -contains-> ops",
      "eng -contains-> ada",
      "eng -contains-> bob",
      "ops -contains-> cy",
    ]);
  });
});

const folders = (parent: (id: string) => unknown = (id) => id) =>
  file({
    folders: [
      { id: "root", name: "Root" },
      { id: "docs", name: "Docs", parent_id: parent("root") },
      { id: "pics", name: "Pictures", parent_id: parent("root") },
      { id: "2024", name: "2024", parent_id: parent("pics") },
    ],
  });

describe("containment from parent pointers", () => {
  it("reads a parent id as contains, from the parent to the record", () => {
    const mapping = inferMapping(folders());
    expect(mapping.relations).toEqual([
      { kind: "Folder", field: "parent_id", target: "Folder", name: "contains", parent: true },
    ]);
    expect(mapping.containment).toEqual(["contains"]);
    const { payload, blueprint } = parseGraphFiles(folders());
    expect(pairsOf(payload.links)).toEqual(["pics -contains-> 2024", "root -contains-> docs", "root -contains-> pics"]);
    expect(blueprint.relations.find((relation) => relation.name === "contains")).toMatchObject({
      character: "containment",
      parentEnd: "source",
    });
  });

  it("reads a numeric parent id too, since its name says it points", () => {
    const numbered = file({
      folders: [
        { id: 1, name: "Root" },
        { id: 2, name: "Docs", parent_id: 1 },
        { id: 3, name: "Pictures", parent_id: 1 },
      ],
    });
    expect(pairsOf(parseGraphFiles(numbered).payload.links)).toEqual(["1 -contains-> 2", "1 -contains-> 3"]);
  });

  it("keeps a reference that is not a parent as a relation named after its field", () => {
    const { payload } = parseGraphFiles(people());
    expect(new Set(payload.links.map((link) => link.type))).toEqual(new Set(["employer"]));
  });
});

describe("a kind-first Mapping is plain data", () => {
  it.each([
    ["a type field", people],
    ["nested children", outline],
    ["parent pointers", () => folders()],
  ])("reads the same after a trip through JSON: %s", (_, files) => {
    const mapping = JSON.parse(JSON.stringify(inferMapping(files())));
    expect(applyMapping(mapping, files())).toEqual(parseGraphFiles(files()));
  });
});

describe("kinds from a type field keep every record, every relation and a name each (review of #142)", () => {
  it("keeps the records that carry no type, as a kind named after their collection", () => {
    const input = file({
      items: [
        ...Array.from({ length: 5 }, (_, index) => ({ id: `a${index}`, type: "alpha" })),
        ...Array.from({ length: 4 }, (_, index) => ({ id: `b${index}`, type: "beta" })),
        { id: "loose" },
      ],
    });
    expect(inferMapping(input).kinds.map((kind) => kind.name).sort()).toEqual(["Item", "alpha", "beta"]);
    const { payload } = parseGraphFiles(input);
    expect(payload.nodes).toHaveLength(10);
    expect(payload.nodes.find((node) => node.id === "loose")?.type).toBe("Item");
  });

  it("reads a list that points at several of the split kinds as one relation to each", () => {
    const tree = file({
      entries: [
        { id: "root", type: "folder", children: ["docs", "a.txt"] },
        { id: "docs", type: "folder", children: ["b.txt", "c.txt"] },
        { id: "a.txt", type: "file" },
        { id: "b.txt", type: "file" },
        { id: "c.txt", type: "file" },
      ],
    });
    const mapping = inferMapping(tree);
    expect(mapping.relations.map((relation) => `${relation.kind} ${relation.field} ${relation.target} ${relation.name}`).sort()).toEqual([
      "folder children file contains",
      "folder children folder contains",
    ]);
    expect(pairsOf(parseGraphFiles(tree).payload.links)).toEqual([
      "docs -contains-> b.txt",
      "docs -contains-> c.txt",
      "root -contains-> a.txt",
      "root -contains-> docs",
    ]);
  });

  it("names two collections' kinds of the same type apart, so neither takes the other's records", () => {
    const org = file({
      people: [
        { id: "p1", type: "internal" },
        { id: "p2", type: "internal" },
        { id: "p3", type: "external" },
      ],
      projects: [
        { id: "x1", type: "internal", owner_id: "p1" },
        { id: "x2", type: "external", owner_id: "p3" },
        { id: "x3", type: "external", owner_id: "p2" },
      ],
    });
    const mapping = inferMapping(org);
    expect(mapping.kinds.map((kind) => kind.name).sort()).toEqual([
      "external people",
      "external project",
      "internal people",
      "internal project",
    ]);
    const { payload } = parseGraphFiles(org);
    expect(new Set(payload.nodes.map((node) => node.id)).size).toBe(payload.nodes.length);
    expect(payload.nodes.find((node) => node.id === "x1")?.type).toBe("internal project");
    expect(JSON.parse(JSON.stringify(mapping))).toEqual(mapping);
    expect(applyMapping(JSON.parse(JSON.stringify(mapping)), org)).toEqual(parseGraphFiles(org));
  });
});
