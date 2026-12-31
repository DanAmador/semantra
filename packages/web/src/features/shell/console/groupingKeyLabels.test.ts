import { describe, expect, it } from "vitest";

import {
  groupingKeyChoices,
  groupingKeyWord,
  sameKey,
} from "./groupingKeyLabels";

import type { GroupingKey, GroupingKeyVocabulary } from "@/entities/query/model/grouping";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const VOCABULARY: GroupingKeyVocabulary = {
  fields: [
    { field: "community", distinct: 73, covered: 392 },
    { field: "kind", distinct: 4, covered: 393 },
  ],
  relations: [
    { relation: "calls", count: 120, containment: false },
    { relation: "contains", count: 80, containment: true },
  ],
  folder: { pathField: "source_file", folderCount: 10 },
  algorithms: ["louvain", "components", "k-core"],
};

describe("the key menu's choices", () => {
  it("lists the engine's vocabulary in its order, in plain words, every algorithm with its own hint", () => {
    expect(groupingKeyChoices(VOCABULARY)).toEqual([
      { key: { kind: "folder" }, label: "Folder", hint: "the folder path, by level" },
      { key: { kind: "field", field: "community" }, label: "Community", hint: "the file's own community field" },
      { key: { kind: "field", field: "kind" }, label: "Kind", hint: "the node's kind" },
      {
        key: { kind: "algorithm", algorithm: "louvain" },
        label: "Communities",
        // This data has its own community field, listed right above: the hints tell the two apart.
        hint: "groups found from the links, not the file's community field",
      },
      {
        key: { kind: "algorithm", algorithm: "components" },
        label: "Components",
        hint: "separate pieces, each held together by links",
      },
      {
        key: { kind: "algorithm", algorithm: "k-core" },
        label: "K-core",
        hint: "layers by how densely linked, densest first",
      },
      { key: { kind: "relation", relation: "contains" }, label: "Contains", hint: "a tree of its contains links" },
      { key: { kind: "relation", relation: "calls" }, label: "Calls", hint: "along its 120 calls links" },
      // The query lines are a key whatever the data holds.
      { key: { kind: "queries" }, label: "Query lines", hint: "Each query line is a Group" },
    ]);
  });

  it("names a key the way the line reads it", () => {
    expect(groupingKeyWord({ kind: "folder" })).toBe("folder");
    expect(groupingKeyWord({ kind: "field", field: "file type" })).toBe("file type");
    // Communities for the stored `louvain` (ticket 048); the other algorithms say their own names.
    expect(groupingKeyWord({ kind: "algorithm", algorithm: "louvain" })).toBe("communities");
    expect(groupingKeyWord({ kind: "algorithm", algorithm: "components" })).toBe("components");
    expect(groupingKeyWord({ kind: "algorithm", algorithm: "k-core" })).toBe("k-core");
  });

  it("uses no em dashes", () => {
    for (const choice of groupingKeyChoices(VOCABULARY)) {
      expect(`${choice.label} ${choice.hint}`).not.toMatch(/—/);
    }
  });

  // ui-audit/363: in Obsidian the Folder row says "by folder", while the web app keeps its own words.
  it("says 'by folder' for Folder in Obsidian and leaves the web app's hint alone (ui-audit/363)", () => {
    expect(groupingKeyChoices(VOCABULARY)[0]).toEqual({
      key: { kind: "folder" },
      label: "Folder",
      hint: "the folder path, by level",
    });
    const restoreHost = setHost({ ...browserHost, kind: "obsidian", preferredLayout: "thin" });
    try {
      expect(groupingKeyChoices(VOCABULARY)[0]).toEqual({
        key: { kind: "folder" },
        label: "Folder",
        hint: "by folder",
      });
    } finally {
      restoreHost();
    }
  });
});

// #151: shared by the live line's GroupKeyMenu and the toolbar's GroupControl, so both check a
// key against the current one the same way.
describe("sameKey", () => {
  it("is true for equal kind and word, false otherwise, and false against undefined", () => {
    expect(sameKey({ kind: "field", field: "assembly" }, { kind: "field", field: "assembly" })).toBe(true);
    expect(sameKey({ kind: "field", field: "assembly" }, { kind: "field", field: "category" })).toBe(false);
    expect(sameKey({ kind: "folder" }, { kind: "algorithm", algorithm: "louvain" })).toBe(false);
    expect(sameKey({ kind: "folder" }, undefined)).toBe(false);
  });
});

describe("a number on the line and in the menu (#211)", () => {
  it("says a number's Bands on the line", () => {
    expect(groupingKeyWord({ kind: "number", number: { of: "field", field: "line count" }, bands: { count: 5 } })).toBe(
      "line count in 5 bands"
    );
  });

  it("counts one number as one key whatever its Bands, and tells numbers apart", () => {
    const size: GroupingKey = { kind: "number", number: { of: "field", field: "size" } };
    expect(sameKey(size, { ...size, bands: { count: 7 } })).toBe(true);
    expect(sameKey(size, { kind: "number", number: { of: "field", field: "lines" } })).toBe(false);
    expect(sameKey(size, { kind: "field", field: "size" })).toBe(false);
  });
});

describe("the key menu's Graph facts (#216)", () => {
  const WITH_FACTS: GroupingKeyVocabulary = {
    ...VOCABULARY,
    // A Dataset with its own links field (as a category), beside the fact.
    fields: [...VOCABULARY.fields, { field: "links", distinct: 3, covered: 40 }],
    facts: [
      { fact: "number of links", kind: "number", hint: "how many links each node has" },
      { fact: "loose", kind: "yes-or-no", hint: "whether a node has no links" },
    ],
  };

  it("offers each fact by its own name, after the algorithms, and a Dataset's links field as a field", () => {
    const choices = groupingKeyChoices(WITH_FACTS);
    expect(choices.map((choice) => choice.label)).toEqual([
      "Folder",
      "Community",
      "Kind",
      "Links",
      "Communities",
      "Components",
      "K-core",
      "Number of links in 4 bands",
      "Loose",
      "Contains",
      "Calls",
      "Query lines",
    ]);
    expect(choices.find((choice) => choice.label === "Number of links in 4 bands")).toEqual({
      key: { kind: "number", number: { of: "fact", fact: "number of links" } },
      label: "Number of links in 4 bands",
      hint: "how many links each node has, in 4 Bands",
    });
    expect(choices.find((choice) => choice.label === "Links")?.hint).toBe("the links field");
    expect(choices.find((choice) => choice.label === "Loose")).toEqual({
      key: { kind: "fact", fact: "loose" },
      label: "Loose",
      hint: "whether a node has no links: yes or no",
    });
    for (const choice of choices) expect(`${choice.label} ${choice.hint}`).not.toMatch(/—/);
  });

  it("names the fact's line word by its name and Bands", () => {
    expect(groupingKeyWord({ kind: "number", number: { of: "fact", fact: "number of links" } })).toBe("number of links in 4 bands");
    expect(groupingKeyWord({ kind: "fact", fact: "loose" })).toBe("loose");
  });
});

describe("the key menu over a real Scene's vocabulary (#216 review: the shell crashed on a drop)", () => {
  it("lists every key the Scene offers, its Graph facts with them, without throwing", async () => {
    const { createGraphologyBrain } = await import("@/entities/brain/model/graphologyBrain");
    const { groupingVocabularyFor } = await import("@/features/scene/derivation/groupings/activeGroupings");
    const brain = createGraphologyBrain();
    for (const id of ["a", "b", "c"]) {
      brain.mutate.addNode(id, { id, label: id, type: "part", active: true, properties: { sourceId: "d1", group: id === "a" ? "x" : "y" } });
    }
    brain.mutate.addEdge("ab", "a", "b", { id: "ab", source: "a", target: "b", type: "contact" });
    const choices = groupingKeyChoices(groupingVocabularyFor(brain));
    expect(choices.find((choice) => choice.label === "Number of links in 4 bands")).toEqual({
      key: { kind: "number", number: { of: "fact", fact: "number of links" } },
      label: "Number of links in 4 bands",
      hint: "how many links each node has, in 4 Bands",
    });
  });
});
