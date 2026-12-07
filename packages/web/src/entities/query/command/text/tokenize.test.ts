import { describe, expect, it } from "vitest";

import { blankRanges, tokenize } from "./tokenize";

const types = (input: string) => tokenize(input).map((t) => t.type);

describe("tokenize", () => {
  it("classifies actions, prefixed atoms, and bare text with char ranges", () => {
    const tokens = tokenize("highlight kind:Person documents");
    expect(tokens.map((t) => [t.type, t.text])).toEqual([
      ["action", "highlight"],
      ["prefixed", "kind:Person"],
      ["text", "documents"],
    ]);
    // Ranges map back to the original string verbatim.
    for (const t of tokens) {
      expect("highlight kind:Person documents".slice(t.start, t.end)).toBe(t.text);
    }
  });

  it("splits a prefixed atom into key + unquoted value", () => {
    const [kind] = tokenize('kind:"Tax Filing"');
    expect(kind).toMatchObject({ type: "prefixed", key: "kind", value: "Tax Filing" });
  });

  it("recognizes neighbor params, parens, and operators", () => {
    expect(types("+2 neighbor out")).toEqual(["depth", "neighbor", "text"]);
    expect(types("not (entity:n1 +1 neighbor)")).toEqual([
      "operator",
      "lparen",
      "prefixed",
      "depth",
      "neighbor",
      "rparen",
    ]);
  });

  it("does not mistake action prefixes inside longer words", () => {
    expect(types("selected hidden")).toEqual(["text", "text"]);
  });

  it("tokenizes path and semicolons", () => {
    expect(types("hide all; path between")).toEqual([
      "action",
      "text",
      "semicolon",
      "path",
      "text",
    ]);
  });

  it("lexes arrow edge patterns with direction and optional type", () => {
    const edge = (input: string) => {
      const tokens = tokenize(input);
      expect(tokens.map((t) => t.type)).toEqual(["text", "edge", "text"]);
      return tokens[1]!;
    };

    expect(edge("A --> B")).toMatchObject({ type: "edge", key: "out", value: "" });
    expect(edge("A <-- B")).toMatchObject({ type: "edge", key: "in", value: "" });
    expect(edge("A -- B")).toMatchObject({ type: "edge", key: "both", value: "" });
    expect(edge("A -knows- B")).toMatchObject({
      type: "edge",
      key: "both",
      value: "knows",
    });
    expect(edge("A -alignedTo-> B")).toMatchObject({
      type: "edge",
      key: "out",
      value: "alignedTo",
    });
    expect(edge("A <-knows- B")).toMatchObject({
      type: "edge",
      key: "in",
      value: "knows",
    });
  });

  it("does not mis-lex an intra-word hyphen as an edge", () => {
    // `co-author` (no surrounding spaces) is a single text token, not an edge.
    const coAuthor = tokenize("co-author");
    expect(coAuthor.map((t) => [t.type, t.text])).toEqual([["text", "co-author"]]);

    // A prefixed atom with a hyphen stays a single prefixed token.
    const [prefixed] = tokenize("kind:co-op");
    expect(prefixed).toMatchObject({ type: "prefixed", key: "kind", value: "co-op" });

    // A single dash (only one `-`) is not an edge: it falls through to text.
    expect(types("A -foo B")).toEqual(["text", "text", "text"]);
  });
});

describe("blankRanges", () => {
  it("blanks the given ranges length-preservingly", () => {
    expect(blankRanges("dim not selected", [[4, 16]])).toBe("dim             ");
  });
});
