// packages/obsidian-plugin/test/linkCompleteness.test.ts
// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { linkCheckNotice, linkCompleteness } from "../src/host/linkCompleteness";

describe("linkCompleteness (plugin spec §11)", () => {
  it("compares the snapshot's refs with resolvedLinks between Markdown notes", () => {
    const check = linkCompleteness(
      { "a.md": { "b.md": 1, "pic.png": 1, "a.md": 2 }, "b.md": { "c.md": 2 }, "board.canvas": { "a.md": 1 } },
      {
        name: "V",
        notes: [
          { path: "a.md", text: "", modified: 0, size: 0, tags: [], refs: [{ kind: "link", target: "b.md" }, { kind: "embed", target: "b.md" }] },
          { path: "b.md", text: "", modified: 0, size: 0, tags: [], refs: [] },
          { path: "c.md", text: "", modified: 0, size: 0, tags: [], refs: [{ kind: "link", target: "a.md" }] },
        ],
      },
    );
    expect(check).toEqual({ notes: 3, expected: 2, found: 1, missing: [["b.md", "c.md"]], extra: 1 });
    // F18: a check that found a difference points to the console, where the pairs are.
    expect(linkCheckNotice(check)).toBe("Links checked: 1 of 2 found, 1 missing. Details in the console.");
  });

  it("counts a same-note link (a [[#Heading]]) on neither side, as the bundle drops it", () => {
    const check = linkCompleteness(
      { "a.md": { "a.md": 3 } },
      { name: "V", notes: [{ path: "a.md", text: "", modified: 0, size: 0, tags: [], refs: [{ kind: "link", target: "a.md", subpath: "#H" }] }] },
    );
    expect(check).toEqual({ notes: 1, expected: 0, found: 0, missing: [], extra: 0 });
  });

  it("keeps the first 20 missing pairs", () => {
    const targets = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`t${i}.md`, 1]));
    const check = linkCompleteness({ "a.md": targets }, { name: "V", notes: [{ path: "a.md", text: "", modified: 0, size: 0, tags: [], refs: [] }] });
    expect(check.expected).toBe(25);
    expect(check.missing).toHaveLength(20);
  });

  it("reads thousands with separators", () => {
    expect(linkCheckNotice({ notes: 5000, expected: 24980, found: 24980, missing: [], extra: 0 })).toBe("Links checked: 24,980 of 24,980 found, 0 missing.");
    expect(linkCheckNotice({ notes: 2, expected: 1, found: 1, missing: [], extra: 2 })).toBe("Links checked: 1 of 1 found, 0 missing. Details in the console.");
  });
});
