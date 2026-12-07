// packages/obsidian-plugin/test/linkPassage.test.ts
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { cutPassage } from "../src/host/linkPassage";

const at = (text: string, link: string) => {
  const start = text.indexOf(link);
  return cutPassage(text, start, start + link.length);
};

describe("cutPassage (ticket 148)", () => {
  it("keeps at most 2 lines before and 8 after the link's line, and highlights the link", () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`);
    lines[5] = "see [[Target]] here";
    const cut = at(lines.join("\n"), "[[Target]]");
    expect(cut.lines).toEqual(["line 3", "line 4", "see [[Target]] here", ...Array.from({ length: 8 }, (_, i) => `line ${i + 6}`)]);
    expect(cut.highlight).toEqual({ line: 2, start: 4, end: 14 });
    expect(cut.lines[2]!.slice(cut.highlight.start, cut.highlight.end)).toBe("[[Target]]");
  });

  it("never crosses the paragraph: a blank line or a --- ends it", () => {
    const text = ["---", "up: x", "---", "first [[T]]", "second", "", "other paragraph"].join("\n");
    const cut = at(text, "[[T]]");
    expect(cut.lines).toEqual(["first [[T]]", "second"]);
    expect(cut.highlight).toEqual({ line: 0, start: 6, end: 11 });
    const inner = at(["a", "", "b", "c [[T]]", "  ", "d"].join("\n"), "[[T]]");
    expect(inner.lines).toEqual(["b", "c [[T]]"]);
    expect(inner.highlight.line).toBe(1);
  });

  it("reads Windows line ends and a link on the first or last line", () => {
    expect(at("[[T]] starts\r\nnext", "[[T]]")).toEqual({ lines: ["[[T]] starts", "next"], highlight: { line: 0, start: 0, end: 5 } });
    expect(at("before\r\nends [[T]]", "[[T]]")).toEqual({ lines: ["before", "ends [[T]]"], highlight: { line: 1, start: 5, end: 10 } });
  });
});
