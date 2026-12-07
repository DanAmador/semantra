import { describe, expect, it } from "vitest";

import { foldLinkLabelText, type FoldLinkLabelInput } from "./foldLinkLabel";

const NAMES: Record<string, string> = {
  a: "Parser",
  b: "Renderer",
  long: "A very long module name that would swallow the Scene",
};
const nameOf = (id: string) => NAMES[id] ?? id;

const link = (extra: Partial<FoldLinkLabelInput> = {}): FoldLinkLabelInput => ({
  source: "a",
  target: "b",
  count: 9,
  forward: 9,
  reverse: 0,
  bidirectional: false,
  types: { calls: 6, imports_from: 3 },
  ...extra,
});

describe("foldLinkLabelText", () => {
  it("reads the two ends with an arrow, the count and the relation types by how many", () => {
    expect(foldLinkLabelText(link(), nameOf)).toBe("Parser → Renderer · 9 connections · Calls 6, Imports From 3");
  });

  it("puts a double arrow on a pair joined both ways, and says how many go each way", () => {
    expect(
      foldLinkLabelText(link({ count: 12, forward: 9, reverse: 3, bidirectional: true }), nameOf)
    ).toBe("Parser ↔ Renderer · 12 connections (9 →, 3 ←) · Calls 6, Imports From 3");
  });

  it("keeps the arrow of a one-way pair pointing the way its source links run", () => {
    expect(foldLinkLabelText(link({ source: "b", target: "a" }), nameOf)).toMatch(/^Renderer → Parser · /);
  });

  it("names a single relation without repeating the count", () => {
    expect(foldLinkLabelText(link({ count: 5, forward: 5, types: { calls: 5 } }), nameOf)).toBe(
      "Parser → Renderer · 5 connections · Calls"
    );
  });

  it("says connection for one, and writes out at most two relations, counting the rest", () => {
    expect(foldLinkLabelText(link({ count: 1, forward: 1, types: { calls: 1 } }), nameOf)).toContain("1 connection ·");
    const many = foldLinkLabelText(
      link({ count: 30, forward: 30, types: { calls: 10, imports: 9, extends: 7, contains: 4 } }),
      nameOf
    );
    expect(many).toBe("Parser → Renderer · 30 connections · Calls 10, Imports 9 +2");
  });

  it("orders relations by count, then name, whatever order they were counted in", () => {
    const label = foldLinkLabelText(link({ types: { b: 2, a: 2, c: 5 } }), nameOf);
    expect(label.endsWith("C 5, A 2 +1")).toBe(true);
  });

  it("calls a link with no relation connected, and leaves the relations off when there are none", () => {
    expect(foldLinkLabelText(link({ types: { "": 9 } }), nameOf)).toBe("Parser → Renderer · 9 connections · Connected");
    expect(foldLinkLabelText(link({ types: {} }), nameOf)).toBe("Parser → Renderer · 9 connections");
  });

  it("shortens a long name, and writes no em dash", () => {
    const label = foldLinkLabelText(link({ source: "long" }), nameOf);
    expect(label.startsWith("A very long module…")).toBe(true);
    expect(label).not.toContain("\u2014");
  });
});
