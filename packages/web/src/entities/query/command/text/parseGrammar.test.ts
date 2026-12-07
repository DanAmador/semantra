import { describe, expect, it } from "vitest";

import { parseEffectorPipeline, type ResolveOperand } from "./parseGrammar";

import { all, byId, byKind } from "@/entities/query/model/derivedQuery";

// A deterministic stub for the Fuse-backed operand resolver so these tests
// exercise grammar structure (order, grouping, params) in isolation.
const resolve: ResolveOperand = (text) => {
  const t = text.trim().toLowerCase();
  if (t.startsWith("kind:")) {
    const k = text.slice(text.indexOf(":") + 1);
    return { source: byKind(k), label: `kind:${k}`, diagnostics: [] };
  }
  if (t.startsWith("entity:")) {
    const id = text.slice(text.indexOf(":") + 1);
    return { source: byId([id]), label: `entity:${id}`, diagnostics: [] };
  }
  if (t === "selected" || t === "selection") {
    return { source: byId(["n1"]), label: "selected", diagnostics: [] };
  }
  if (t === "all" || t === "everything") {
    return { source: all(), label: "all", diagnostics: [] };
  }
  return {
    label: text,
    diagnostics: [{ severity: "error", message: `Unresolved "${text}".` }],
  };
};

describe("parseEffectorPipeline", () => {
  it("parses neighbor depth + direction params", () => {
    expect(parseEffectorPipeline("+2 neighbor out", resolve).effectors).toEqual([
      { kind: "neighbors", depth: 2, direction: "out" },
    ]);
    expect(
      parseEffectorPipeline("neighbor depth:3 dir:in", resolve).effectors
    ).toEqual([{ kind: "neighbors", depth: 3, direction: "in" }]);
    expect(parseEffectorPipeline("neighbor", resolve).effectors).toEqual([
      { kind: "neighbors", depth: 1, direction: "both" },
    ]);
  });

  it("folds effectors in author (encounter) order", () => {
    const forward = parseEffectorPipeline("+1 neighbor not selected", resolve)
      .effectors;
    expect(forward.map((e) => e.kind)).toEqual(["neighbors", "not"]);

    const reversed = parseEffectorPipeline("not selected +1 neighbor", resolve)
      .effectors;
    expect(reversed.map((e) => e.kind)).toEqual(["not", "neighbors"]);
  });

  it("lowers a parenthesized group to a derive() set-op operand", () => {
    const { effectors, chips } = parseEffectorPipeline(
      "not (entity:n1 +1 neighbor)",
      resolve
    );
    expect(effectors).toEqual([
      {
        kind: "not",
        source: {
          kind: "derive",
          source: { kind: "byId", ids: ["n1"] },
          effectors: [{ kind: "neighbors", depth: 1, direction: "both" }],
        },
      },
    ]);
    expect(chips[0]?.label).toBe("not (entity:n1 +1 neighbor)");
  });

  it("blanks consumed set-op clauses but leaves neighbor text in stripped text", () => {
    const { strippedText } = parseEffectorPipeline(
      "dim not selected +1 neighbor",
      resolve
    );
    expect(strippedText).toContain("dim");
    expect(strippedText).toContain("+1 neighbor");
    expect(strippedText).not.toContain("selected");
  });

  it("demotes an operator with no recognized operand (no effector)", () => {
    const { effectors, strippedText } = parseEffectorPipeline(
      "people and direct neighbors",
      resolve
    );
    // `and` has no kind:/entity:/selected/all operand → not a set-op.
    expect(effectors.some((e) => e.kind === "and")).toBe(false);
    expect(strippedText).toContain("and");
  });

  it("flags an unclosed group", () => {
    const { diagnostics } = parseEffectorPipeline(
      "not (entity:n1 +1 neighbor",
      resolve
    );
    expect(diagnostics.some((d) => d.message.includes("Unclosed"))).toBe(true);
  });

  it("flags an empty group", () => {
    const { diagnostics } = parseEffectorPipeline("not ()", resolve);
    expect(diagnostics.some((d) => d.message.includes("Empty"))).toBe(true);
  });
});
