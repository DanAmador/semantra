import { readFileSync } from "node:fs";

import { readGraphFiles } from "@semantra/core";
import { describe, expect, it } from "vitest";

import { defaultCategoryField, detectPathField, groupingKeyVocabulary } from "./groupingVocabulary";

import { GROUPING_ALGORITHMS } from "@/entities/query/model/grouping";

/** The Graphify sample read as a drop reads it: with its ready mapping (#141). */
const readAsDropped = (json: unknown) => readGraphFiles([{ name: "graph.json", json }]).result;

const SAMPLE = readAsDropped(
  JSON.parse(
    readFileSync(
      new URL("../../../../../public/samples/obsidian-library-linker.graph.json", import.meta.url),
      "utf8"
    )
  )
).payload;

describe("groupingKeyVocabulary on the shipped Graphify sample", () => {
  const vocabulary = groupingKeyVocabulary(SAMPLE);

  it("offers community and kind as category fields, community first", () => {
    // community_name only names community; file_type repeats the kind; source_file is the
    // path (folder covers it); source_location has too many values to be a category.
    expect(vocabulary.fields.map((entry) => entry.field)).toEqual(["community", "kind"]);
    expect(vocabulary.fields[0]).toEqual({ field: "community", distinct: 73, covered: 392 });
  });

  it("offers folder from the source_file path", () => {
    expect(vocabulary.folder).toEqual({ pathField: "source_file", folderCount: 10 });
  });

  it("offers every relation, containment first, then by link count", () => {
    expect(vocabulary.relations.slice(0, 4)).toEqual([
      { relation: "contains", count: 98, containment: true },
      { relation: "method", count: 135, containment: true },
      { relation: "calls", count: 195, containment: false },
      { relation: "references", count: 43, containment: false },
    ]);
    expect(vocabulary.relations).toHaveLength(9);
  });

  it("offers the algorithm list", () => {
    expect(vocabulary.algorithms).toEqual(GROUPING_ALGORITHMS);
  });
});

describe("the category field rule", () => {
  const nodes = Array.from({ length: 10 }, (_, index) => ({
    id: `n${index}`,
    label: `n${index}`,
    properties: {
      one: "same",
      few: index % 3,
      many: `v${index % 4}`,
      tooMany: `v${index % 5}`,
      nested: { value: index },
    },
  }));

  it("keeps fields with at least 2 values and at most 40% as many values as nodes", () => {
    const vocabulary = groupingKeyVocabulary({ nodes, links: [] });
    expect(vocabulary.fields.map((entry) => entry.field)).toEqual(["few", "many"]);
    expect(vocabulary.folder).toBeNull();
  });

  it("offers kind when nodes carry more than one kind", () => {
    const typed = nodes.map((node, index) => ({ ...node, type: index % 2 ? "a" : "b" }));
    expect(groupingKeyVocabulary({ nodes: typed, links: [] }).fields.map((entry) => entry.field)).toContain(
      "kind"
    );
  });
});

describe("defaultCategoryField: what the Cluster preset sorts by with nothing arranging (#119)", () => {
  const parts = Array.from({ length: 10 }, (_, index) => ({
    id: `p${index}`,
    type: index < 6 ? "Part" : "Part group",
    sourceId: "bike",
    properties: { assembly: `A${index % 3}`, serial: `s${index}` },
  }));

  it("takes the category field the Blueprint offers first, before the kind", () => {
    // The Mapping groups by assembly; assembly and the kind cover every node, so name order decides.
    const told = () => ({ groupFields: new Set(["assembly"]), containment: new Map<string, boolean>() });
    const vocabulary = groupingKeyVocabulary({ nodes: parts, links: [] }, told);
    expect(vocabulary.fields.map((entry) => entry.field)).toEqual(["assembly", "kind"]);
    expect(defaultCategoryField(vocabulary)).toBe("assembly");
  });

  it("falls back to the node's kind when the Blueprint names no category field", () => {
    const told = () => ({ groupFields: new Set<string>(), containment: new Map<string, boolean>() });
    const kindless = parts.map(({ type: _type, ...node }) => node);
    const vocabulary = groupingKeyVocabulary({ nodes: kindless, links: [] }, told);
    expect(vocabulary.fields).toEqual([]);
    expect(defaultCategoryField(vocabulary)).toBe("kind");
    expect(defaultCategoryField(groupingKeyVocabulary({ nodes: [], links: [] }))).toBe("kind");
  });

  it("is the kind for Graphify-shaped data whose kind is offered first", () => {
    const vocabulary = {
      ...groupingKeyVocabulary({ nodes: [], links: [] }),
      fields: [
        { field: "kind", distinct: 4, covered: 393 },
        { field: "community", distinct: 73, covered: 392 },
      ],
    };
    expect(defaultCategoryField(vocabulary)).toBe("kind");
  });
});

describe("detectPathField", () => {
  it("finds the Graphify path field and ignores data without one", () => {
    expect(detectPathField(SAMPLE.nodes)).toBe("source_file");
    expect(detectPathField([{ id: "a", properties: { url: "https://x.org/a" } }])).toBeNull();
    expect(detectPathField([{ id: "a", properties: { path: "docs/a.md" } }])).toBe("path");
  });
});
