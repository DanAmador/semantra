import { describe, expect, it } from "vitest";

import {
  boostEmptySceneSuggestions,
  hasLeadingCommandVerb,
  orderSuggestions,
} from "./orderSuggestions";

import type { CommandCandidate } from "@/entities/query/command/text";

const candidate = (
  id: string,
  group: CommandCandidate["group"] = "Traversal"
): CommandCandidate => ({
  id,
  label: id,
  group,
  confidence: 1,
  program: { sourceText: "", statements: [] },
  commands: [],
  diagnostics: [],
  chips: [],
  disabled: false,
});

describe("hasLeadingCommandVerb", () => {
  it("detects a leading load verb", () => {
    expect(hasLeadingCommandVerb("load kind:Person")).toBe(true);
  });

  it("detects a leading attach/connect verb", () => {
    expect(hasLeadingCommandVerb("attach wikidata")).toBe(true);
    expect(hasLeadingCommandVerb("connect my-source")).toBe(true);
  });

  it("detects a leading semantic (sink) verb", () => {
    expect(hasLeadingCommandVerb("semantic climate change")).toBe(true);
  });

  it("no longer treats the retired `ask` verb as a command verb", () => {
    // `ask` was removed from the grammar (no live backend); leading `ask` now
    // reads as plain entity text, so entity hits rank first.
    expect(hasLeadingCommandVerb("ask what is the capital of France")).toBe(false);
  });

  it("returns false for plain entity-like text", () => {
    expect(hasLeadingCommandVerb("Albert Einstein")).toBe(false);
  });

  it("ignores leading whitespace", () => {
    expect(hasLeadingCommandVerb("   load foo")).toBe(true);
  });
});

describe("orderSuggestions", () => {
  const entitySuggestions = [candidate("entity-1"), candidate("entity-2")];
  const base = [candidate("base-1"), candidate("base-2")];

  it("orders command candidates first for verb-leading input", () => {
    const result = orderSuggestions("load kind:Person", entitySuggestions, base);
    expect(result.map((c) => c.id)).toEqual(["base-1", "base-2", "entity-1", "entity-2"]);
  });

  it("orders entity candidates first for plain text input", () => {
    const result = orderSuggestions("Albert Einstein", entitySuggestions, base);
    expect(result.map((c) => c.id)).toEqual(["entity-1", "entity-2", "base-1", "base-2"]);
  });

  it("keeps behavior stable when there are no entity suggestions", () => {
    const result = orderSuggestions("load kind:Person", [], base);
    expect(result.map((c) => c.id)).toEqual(["base-1", "base-2"]);
  });

  // Review C1: a selector word inside a title is not grammar.
  it.each(["The Theory of Everything", "All Quiet on the Western Front", "Match Point", "And Then There Were None"])(
    "orders entity candidates first for the title `%s`",
    (title) => {
      const result = orderSuggestions(title, entitySuggestions, base);
      expect(result.map((c) => c.id)).toEqual(["entity-1", "entity-2", "base-1", "base-2"]);
    }
  );

  it("orders entities first when input merely starts with a verb-like substring (no false match)", () => {
    // "Loadstar" begins with "load" but is not the verb "load"; leadingVerbRegExp
    // anchors with `^(...)\b`, so this must NOT be treated as verb-leading input.
    const result = orderSuggestions("Loadstar Corporation", entitySuggestions, base);
    expect(result.map((c) => c.id)).toEqual(["entity-1", "entity-2", "base-1", "base-2"]);
  });

  // N1: a leading lens verb (highlight/hide/dim/…) only ranks `base` first when `base`
  // actually contains something runnable. Structural verbs (load/attach/connect/detach/
  // semantic) are unaffected — see the `load kind:Person` cases above, whose `base` fixture
  // has no `commands` populated and still ranks first.
  describe("N1: the lens-verb branch only leads when `base` has a runnable candidate", () => {
    const disabledBase = [
      { ...candidate("dim-kind-human"), disabled: true, commands: [] },
    ];
    const runnableBase = [
      {
        ...candidate("dim-kind-human"),
        disabled: false,
        commands: [{ family: "traversal", kind: "applyEffect" } as never],
      },
    ];

    it('orders entities first for "Dim Sum" when the only lens row is disabled (no real dim command)', () => {
      const result = orderSuggestions("Dim Sum", entitySuggestions, disabledBase);
      expect(result.map((c) => c.id)).toEqual(["entity-1", "entity-2", "dim-kind-human"]);
    });

    it('still orders the command first when a leading lens verb DOES have a runnable row (e.g. "dim human")', () => {
      const result = orderSuggestions("dim human", entitySuggestions, runnableBase);
      expect(result.map((c) => c.id)).toEqual(["dim-kind-human", "entity-1", "entity-2"]);
    });

    it("leaves the structural branch ungated: `load kind:Person` still leads with an all-disabled, commandless base", () => {
      const result = orderSuggestions("load kind:Person", entitySuggestions, disabledBase);
      expect(result.map((c) => c.id)).toEqual(["dim-kind-human", "entity-1", "entity-2"]);
    });
  });
});

describe("boostEmptySceneSuggestions (EL4 / EL-R4 empty-scene context boost)", () => {
  // Deliberately places the verb rows (Structural) last and the grammar-token rows
  // (Traversal group) first, to exercise the boost's reordering regardless of
  // GRAMMAR_TEMPLATES' own declaration order.
  const templates = [
    candidate("template-highlight-kind", "Traversal"),
    candidate("template-select-neighbors", "Traversal"),
    candidate("template-filter-properties", "Traversal"),
    candidate("template-edge-traversal", "Traversal"),
    candidate("template-path", "Structural"),
    candidate("template-graph-rag", "Structural"),
    candidate("template-find", "Structural"),
  ];

  // #76: no `seed` row to hoist any more; the verb rows lead in their own order.
  it("ranks the verb rows first and sinks grammar-token (Traversal) rows last when the scene is empty", () => {
    const result = boostEmptySceneSuggestions(templates, true);
    expect(result.slice(0, 3).map((c) => c.id)).toEqual([
      "template-path",
      "template-graph-rag",
      "template-find",
    ]);
    // …then the grammar-token rows, all after the primaries.
    expect(result.slice(3).every((c) => c.group === "Traversal")).toBe(true);
  });

  it("leaves ordering untouched once the scene has content", () => {
    const result = boostEmptySceneSuggestions(templates, false);
    expect(result.map((c) => c.id)).toEqual(templates.map((c) => c.id));
  });
});

describe("N1 (round 3). Fuzzy parser rows never lead", () => {
  const runnable = (id: string, resolution: CommandCandidate["resolution"]): CommandCandidate => ({
    ...candidate(id),
    commands: [{ family: "traversal", kind: "hideKind", nodeKind: "human" }],
    resolution,
  });
  const entity = candidate("wikidata-search:Q1", "Structural");

  it("a verb whose only runnable row is a fuzzy guess ranks entities first", () => {
    const base = [runnable("text:primary:Dim Sum", "fuzzy")];
    expect(hasLeadingCommandVerb("Dim Sum", base)).toBe(false);
    expect(orderSuggestions("Dim Sum", [entity], base).map((c) => c.id)).toEqual([
      "wikidata-search:Q1",
      "text:primary:Dim Sum",
    ]);
  });

  it.each(["explicit", "exact", "typo"] as const)("a %s runnable row leads", (resolution) => {
    const base = [runnable("text:primary:dim human", resolution)];
    expect(hasLeadingCommandVerb("dim human", base)).toBe(true);
    expect(orderSuggestions("dim human", [entity], base)[0]?.id).toBe("text:primary:dim human");
  });

  it("when the command leads, its fuzzy siblings still sit below the entity rows", () => {
    const base = [
      runnable("text:primary:dim Samuel Beckett", "exact"),
      runnable("text:entity:Q2:dim Samuel Beckett", "fuzzy"),
    ];
    expect(orderSuggestions("dim Samuel Beckett", [entity], base).map((c) => c.id)).toEqual([
      "text:primary:dim Samuel Beckett",
      "wikidata-search:Q1",
      "text:entity:Q2:dim Samuel Beckett",
    ]);
  });
});
