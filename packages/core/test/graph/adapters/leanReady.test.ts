import { describe, expect, it } from "vitest";

import {
  LEAN_PATH_DEFAULTS,
  LEAN_READY_MAPPING,
  leanDocsUrl,
  LEAN_HIDDEN_PROPERTIES,
  leanStatementsOf,
  leanWikidataUrl,
  MAP_OF_MATH_DEPENDENCIES,
  MAP_OF_MATH_PART_OF,
  mostUsedDeclarations,
} from "../../../src/graph/adapters/ready/lean";
import { compactGraphFromProofMap, findNode, nodeId } from "../../../src/graph/index/compactGraph";

const ndjson = (records: readonly object[]) => new TextEncoder().encode(records.map((record) => JSON.stringify(record)).join("\n"));

/** Five declarations: `base` is used by all the others, `mid` by two. */
const GRAPH = compactGraphFromProofMap([
  ndjson([
    { t: "meta", docsRoot: "https://docs.example/" },
    { t: "topic", id: "overview:Logic", label: "Logic", parent: null },
    { t: "module", name: "Mathlib.Logic.Basic", folder: "overview:Logic", imports: [] },
    ...["base", "mid", "a", "b", "c"].map((name, id) => ({ t: "decl", id, kind: "theorem", module: "Mathlib.Logic.Basic", name })),
    { t: "uses", id: 1, stmt: [0], proof: [], ex: [] },
    { t: "uses", id: 2, stmt: [], proof: [0, 1], ex: [0] },
    { t: "uses", id: 3, stmt: [], proof: [0, 1], ex: [] },
    { t: "uses", id: 4, stmt: [], proof: [0], ex: [] },
    { t: "link", rel: "wikidata", qid: "Q1", decl: "base" },
    { t: "link", rel: "wikidata", qid: "Q2", decl: "base" },
    { t: "link", rel: "wikidata", qid: "Q9", decl: "missing" },
  ]),
]);

describe("the Lean Ready mapping", () => {
  it("contains by module, folder and topic, and names its entry", () => {
    expect(LEAN_READY_MAPPING.id).toBe("lean");
    expect(LEAN_READY_MAPPING.mapping.containment).toEqual(["in", "topic"]);
  });

  it("names the map of math's six links, nests by part of alone (parent at the target), and reads the other five as dependencies", () => {
    expect([MAP_OF_MATH_PART_OF, ...MAP_OF_MATH_DEPENDENCIES]).toEqual(["part of", "builds on", "proves with", "is about", "uses", "rests on"]);
    const relations = LEAN_READY_MAPPING.summary!.relations;
    expect(relations.map((relation) => relation.name)).toEqual(["part of", "builds on", "proves with", "is about", "uses", "rests on"]);
    expect(relations.filter((relation) => relation.character === "containment")).toEqual([
      expect.objectContaining({ name: "part of", parentEnd: "target" }),
    ]);
    expect(LEAN_READY_MAPPING.mapping.readings.relations).toEqual(
      MAP_OF_MATH_DEPENDENCIES.map((relation) => ({ relation, meaning: "dependency" })),
    );
    // `part of` is left to its tree shape (child to parent): naming it a containment here would read it parent to child.
    expect(LEAN_READY_MAPPING.mapping.containment).not.toContain(MAP_OF_MATH_PART_OF);
  });

  it("ranks declarations by how many others use them, most first, and takes only as many as asked", () => {
    const names = (count: number) => mostUsedDeclarations(GRAPH, count).map((node) => nodeId(GRAPH, node));
    expect(names(2)).toEqual(["base", "mid"]);
    expect(names(100)).toEqual(["base", "mid"]);
    expect(LEAN_PATH_DEFAULTS.skipMostUsed).toBe(100);
  });

  it("keeps the first Wikidata id a declaration is given, and drops a link to a declaration the file lacks", () => {
    expect(GRAPH.wikidata).toEqual({ [findNode(GRAPH, "base")]: "Q1" });
  });

  it("builds a declaration's docs page from its module, its name and the docs root", () => {
    expect(leanDocsUrl("Mathlib.Logic.Basic", "not_not")).toBe(
      "https://leanprover-community.github.io/mathlib4_docs/Mathlib/Logic/Basic.html#not_not",
    );
    expect(leanDocsUrl("A.B", "x", "https://docs.example")).toBe("https://docs.example/A/B.html#x");
  });

  it("reads a Concept as it reads a Theorem", () => {
    const roles = (kind: string) => LEAN_READY_MAPPING.mapping.readings.kinds.find((reading) => reading.kind === kind)?.roles;
    expect(roles("Concept")).toEqual(roles("Theorem"));
  });

  it("builds a Wikidata address from an id only, and keeps well-formed statements only", () => {
    expect(leanWikidataUrl({ wikidata: "Q189136" })).toBe("https://www.wikidata.org/wiki/Q189136");
    expect(leanWikidataUrl({ wikidata: "javascript:1" })).toBeNull();
    expect(leanWikidataUrl({})).toBeNull();
    expect(LEAN_HIDDEN_PROPERTIES).toEqual(["wikidata", "docsUrl", "statements", "statementKinds", "statementDocs"]);
    expect(leanStatementsOf({ statements: ["a", "b"], statementKinds: ["theorem", "def"], statementDocs: ["https://x/a"] })).toEqual([
      { decl: "a", leanKind: "theorem", docsUrl: "https://x/a" },
    ]);
    expect(leanStatementsOf(undefined)).toEqual([]);
  });
});
