import { describe, expect, it } from "vitest";

import {
  addToken,
  commandStringFromTokens,
  isSuggestableHandle,
  nextSlots,
  slotState,
  slotHint,
  suggestNextChunks,
  type ComposerToken,
} from "./composerTokens";

import type { QueryTextContext } from "@/entities/query/command/text";


const context: QueryTextContext = {
  knownKinds: ["Person", "Document", "Company"],
  entities: [
    { id: "n1", label: "Ada Lovelace", type: "Person" },
    { id: "n2", label: "Analytical Engine", type: "Document" },
  ],
  dataSources: [
    { sourceId: "proj-1", sourceName: "History Archive", status: "loaded", nodes: 42 },
  ],
  selectedNodeIds: ["n1"],
  selectedEdgeKeys: [],
};

const token = (
  type: ComposerToken["type"],
  text: string,
  label = text
): ComposerToken => ({ id: `${type}:${text}`, type, text, label });

describe("composerTokens", () => {
  it("orders the command string by slot regardless of insertion order", () => {
    const tokens = [
      token("effector", "+1 neighbor"),
      token("source", "kind:Person", "Person"),
      token("action", "highlight"),
    ];
    expect(commandStringFromTokens(tokens)).toBe(
      "highlight kind:Person +1 neighbor"
    );
  });

  it("replaces single-slot tokens in place but appends multi-slot ones", () => {
    let tokens: ComposerToken[] = [];
    tokens = addToken(tokens, token("action", "highlight"));
    tokens = addToken(tokens, token("action", "dim"));
    expect(tokens.filter((t) => t.type === "action")).toHaveLength(1);
    expect(tokens[0]?.text).toBe("dim");

    tokens = addToken(tokens, token("effector", "+1 neighbor"));
    tokens = addToken(tokens, token("effector", "path between"));
    expect(tokens.filter((t) => t.type === "effector")).toHaveLength(2);
  });

  it("derives slot state including structural action kinds", () => {
    expect(slotState([token("action", "load")]).structuralKind).toBe("load");
    expect(slotState([token("action", "semantic")]).structuralKind).toBe("query");
    // `ask` was retired from the grammar — it's no longer a query verb.
    expect(slotState([token("action", "ask")]).structuralKind).toBeNull();
    expect(slotState([token("action", "highlight")]).structuralKind).toBeNull();
    expect(slotState([token("source", "all")]).hasSource).toBe(true);
  });

  it("suggests actions (effects + structural verbs) when none chosen yet", () => {
    const suggestions = suggestNextChunks("", [], context);
    const labels = suggestions.map((s) => s.label);
    expect(labels).toContain("highlight");
    expect(labels).toContain("load");
    expect(labels).toContain("attach");
    // `find` was retired: the composer no longer offers a phantom search verb the
    // runtime wouldn't execute.
    expect(labels).not.toContain("find");
  });

  it("offers kind/entity/selector sources once an effect action is present", () => {
    const tokens = [token("action", "highlight")];
    const ids = suggestNextChunks("", tokens, context).map((s) => s.id);
    expect(ids).toContain("kind:Person");
    expect(ids).toContain("entity:n1");
    expect(ids).toContain("selector:selected");
  });

  it("fuzzy-matches the draft against doc aliases (people -> Person)", () => {
    const tokens = [token("action", "highlight")];
    const top = suggestNextChunks("people", tokens, context)[0];
    expect(top?.token.text).toBe("Person");
  });

  it("narrows to project pills after a load action", () => {
    const tokens = [token("action", "load")];
    const suggestions = suggestNextChunks("", tokens, context);
    expect(suggestions.every((s) => s.token.text === "History Archive")).toBe(
      true
    );
  });

  it("returns no doc suggestions for semantic (free text expected)", () => {
    expect(
      suggestNextChunks("", [token("action", "semantic")], context)
    ).toHaveLength(0);
  });

  it("stops offering sources once one is chosen but keeps modifiers", () => {
    const tokens = [token("action", "highlight"), token("source", "kind:Person", "Person")];
    const groups = suggestNextChunks("", tokens, context).map((s) => s.token.type);
    expect(groups).not.toContain("source");
    expect(groups).toContain("effector");
  });

  it("searches the full vocabulary on a typed draft, across categories", () => {
    // No action yet, but typing a source-ish term still surfaces source pills
    // (build-by-parts: not gated to the action slot).
    const ids = suggestNextChunks("person", [], context).map((s) => s.id);
    expect(ids).toContain("kind:Person");

    // An action term still matches even when not leading with it.
    const actionIds = suggestNextChunks("hide", [], context).map((s) => s.id);
    expect(actionIds.some((id) => id.includes("hide"))).toBe(true);
  });

  it("keeps finding sources on a typed draft even after one is chosen", () => {
    const tokens = [token("action", "highlight"), token("source", "kind:Person", "Person")];
    const top = suggestNextChunks("engine", tokens, context)[0];
    expect(top?.token.text).toBe('entity:"Analytical Engine"');
  });
});

describe("caret-aware slots", () => {
  it("expects a source at the start, then combine/expand after one", () => {
    expect(nextSlots([], true).sections).toEqual(["source"]);
    expect(nextSlots([token("source", "kind:Person")], true).sections).toEqual([
      "combine",
      "expand",
    ]);
  });

  it("expects a source again right after an operator or open group", () => {
    expect(nextSlots([token("set-op", "and")], true).sections).toEqual(["source"]);
    expect(nextSlots([token("text", "(", "(")], true).sections).toEqual(["source"]);
  });

  it("surfaces an action slot only at the start in classic (non-selector) mode", () => {
    expect(nextSlots([], false).sections).toContain("action");
    expect(nextSlots([], true).sections).not.toContain("action");
  });

  it("gives a human slot hint for the caret position", () => {
    expect(slotHint([], true)).toBe("a source");
    expect(slotHint([token("source", "kind:Person")], true)).toBe(
      "an operator or expand"
    );
  });
});

describe("suggestable handles (audit M7)", () => {
  it("hides autogen scratch handles from suggestions", () => {
    expect(isSuggestableHandle("autogen_queryeffect3c2d5244")).toBe(false);
    expect(isSuggestableHandle("mySavedQuery")).toBe(true);
  });

  it("never surfaces an autogen_* named-query handle as a source suggestion", () => {
    const contextWithAutogen: QueryTextContext = {
      ...context,
      namedQueries: [
        { handle: "autogen_queryeffect3c2d5244", id: "nq-1", resultId: "r1" },
        { handle: "mySavedQuery", id: "nq-2", resultId: "r2", label: "My saved query" },
      ],
    };
    const ids = suggestNextChunks("", [token("action", "highlight")], contextWithAutogen).map(
      (s) => s.id
    );
    expect(ids).not.toContain("named-query:nq-1");
    expect(ids).toContain("named-query:nq-2");
  });
});

describe("valid-first suggestions with fuzzy fallback", () => {
  it("only offers what fits the caret in the resting state", () => {
    // After a source, no bare second source — only modifiers/operators.
    const sections = suggestNextChunks(
      "",
      [token("source", "kind:Person", "Person")],
      context
    ).map((s) => s.section);
    expect(sections).not.toContain("source");
    expect(new Set(sections)).toEqual(new Set(["combine", "expand"]));
  });

  it("tags off-slot matches as a fuzzy fallback when typing", () => {
    // After a source, typing a kind name still surfaces it — but flagged fuzzy.
    const hit = suggestNextChunks(
      "document",
      [token("source", "kind:Person", "Person")],
      context
    ).find((s) => s.token.text === "Document");
    expect(hit?.section).toBe("fuzzy");
  });
});
