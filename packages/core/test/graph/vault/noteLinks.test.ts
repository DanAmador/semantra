// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { blockerNumbers, blockerRefs, blockOf, indexVault, noteRefs as refsWithOffsets, resolveRef } from "../../../src/graph/vault/noteLinks";

/** The refs without their source offsets, which the shape tests do not pin. */
const noteRefs = (body: string) => refsWithOffsets(body).map(({ offset: _offset, ...ref }) => ref);

const PATHS = [
  "wayfinder/README.md",
  "wayfinder/garden/map.md",
  "wayfinder/garden/issues/591-a-bed-s-watering.md",
  "wayfinder/garden/issues/610-what-the-shed-needs.md",
  "notes/Deep/Shared Name.md",
  "notes/Shared Name.md",
];

describe("noteRefs", () => {
  it("finds markdown links, wikilinks, embeds, numbers, tags and blockers", () => {
    const refs = noteRefs(
      [
        "See [the watering ticket](issues/591-a-bed-s-watering.md) and [[Shared Name|alias]].",
        "![[Shared Name]] is embedded, #591 is a reference, #design is a tag.",
        "Blocked by: 610, 611",
      ].join("\n"),
    );
    expect(refs).toEqual([
      { kind: "md", target: "issues/591-a-bed-s-watering.md" },
      { kind: "wiki", target: "Shared Name" },
      { kind: "embed", target: "Shared Name" },
      { kind: "number", target: "591" },
      { kind: "tag", target: "design" },
      { kind: "blocker", target: "610" },
      { kind: "blocker", target: "611" },
    ]);
  });

  it("reads a wikilink's heading and alias off the target", () => {
    expect(noteRefs("[[Note#A heading|shown]]")).toEqual([{ kind: "wiki", target: "Note", subpath: "#A heading" }]);
  });

  it("ignores an http link and an image", () => {
    expect(noteRefs("[docs](https://example.com) ![alt](cover.png)")).toEqual([]);
  });

  it("keeps the note of an anchored markdown link, and the anchor as its subpath", () => {
    expect(noteRefs("[phase two](map.md#phase-two)")).toEqual([{ kind: "md", target: "map.md", subpath: "#phase-two" }]);
  });

  it("reads a markdown embed, and a block reference's subpath", () => {
    expect(noteRefs("![x](a.md) and [y](b.md#^z)")).toEqual([
      { kind: "md", target: "b.md", subpath: "#^z" },
      { kind: "mdEmbed", target: "a.md" },
    ]);
    expect(noteRefs("[[B#^p1]] and ![[C#^p2|alias]]")).toEqual([
      { kind: "wiki", target: "B", subpath: "#^p1" },
      { kind: "embed", target: "C", subpath: "#^p2" },
    ]);
  });

  it("does not read an embedded image, or an embed of a URL, as a note", () => {
    expect(noteRefs("![alt](cover.png) ![web](https://example.com/a.md)")).toEqual([]);
  });

  it("skips a wikilink to a heading of its own note", () => {
    expect(noteRefs("[[#Heading]] and [[#^blk]]")).toEqual([]);
  });

  it("does not read an in-page anchor link's target as a number or a tag", () => {
    expect(noteRefs("[jump](#610-notes) and [again](#design)")).toEqual([]);
  });

  it("reads a body Blocked by line as blockers only, never also as number references", () => {
    expect(noteRefs("Prose.\n\nBlocked by: #610, #611\n\nSee #612.")).toEqual([
      { kind: "number", target: "612" },
      { kind: "blocker", target: "610" },
      { kind: "blocker", target: "611" },
    ]);
  });

  it("reads a number written in bold, in italics, in brackets or in quotes", () => {
    expect(noteRefs(`**#610** _#611_ [#612] "#613" '#614'`).map((ref) => ref.target)).toEqual([
      "610",
      "611",
      "612",
      "613",
      "614",
    ]);
  });

  it("reads a 200 KB body built to make an unbounded link scan quadratic in well under a second", () => {
    for (const body of ["[[a".repeat(70_000), "[a](".repeat(50_000), "![[a".repeat(50_000), "[".repeat(200_000)]) {
      const started = performance.now();
      noteRefs(body);
      expect(performance.now() - started).toBeLessThan(500);
    }
  });
});

describe("source offsets and block ids", () => {
  it("gives each ref the offset where it starts in the body, so refs can be read in document order", () => {
    const body = "[[B#^p1]] then [x](B.md#^p2) then ![[C]]";
    const byKind = Object.fromEntries(refsWithOffsets(body).map((ref) => [ref.kind, ref.offset]));
    expect(byKind).toEqual({ wiki: 0, md: body.indexOf("[x]"), embed: body.indexOf("![[C]]") });
    // Sorted by kind, not by position: the offset is what recovers document order.
    expect(refsWithOffsets(body).map((ref) => ref.kind)).toEqual(["md", "wiki", "embed"]);
  });

  it("reads a block id off a subpath, and nothing off a heading, an empty block or no subpath", () => {
    expect(blockOf("#^p1")).toBe("p1");
    expect(blockOf("#Heading")).toBeUndefined();
    expect(blockOf("#^")).toBeUndefined();
    expect(blockOf(undefined)).toBeUndefined();
  });
});

describe("blockerNumbers", () => {
  it("reads a comma-separated list", () => {
    expect(blockerNumbers("610, 611")).toEqual(["610", "611"]);
  });

  it("reads a hash-prefixed list", () => {
    expect(blockerNumbers("#610 #611")).toEqual(["610", "611"]);
  });

  it("drops words that are not ticket numbers", () => {
    expect(blockerNumbers("610, see notes")).toEqual(["610"]);
  });

  it("reads nothing from an empty value", () => {
    expect(blockerNumbers("")).toEqual([]);
  });

  it("reads a number that ends a sentence or a clause", () => {
    expect(blockerNumbers("3, 4.")).toEqual(["3", "4"]);
    expect(blockerNumbers("#5; 6: (see 7)")).toEqual(["5", "6", "7"]);
  });
});

describe("blockerRefs", () => {
  it("reads the numbers of a plain list as blocker refs", () => {
    expect(blockerRefs("610, #611")).toEqual([
      { kind: "blocker", target: "610" },
      { kind: "blocker", target: "611" },
    ]);
  });

  it("reads each wikilink of a frontmatter list by its path, dropping the alias", () => {
    expect(blockerRefs("[[wayfinder/semantra/issues/029 Search a vault|029]], [[wayfinder/semantra/issues/028 Tags|028]]")).toEqual([
      { kind: "wiki", target: "wayfinder/semantra/issues/029 Search a vault" },
      { kind: "wiki", target: "wayfinder/semantra/issues/028 Tags" },
    ]);
  });

  it("does not read a number out of an alias or a heading", () => {
    expect(blockerRefs("[[issues/a note|ticket 29]], [[b#Section 3]], 7")).toEqual([
      { kind: "wiki", target: "issues/a note" },
      { kind: "wiki", target: "b", subpath: "#Section 3" },
      { kind: "blocker", target: "7" },
    ]);
  });

  it("reads nothing from an empty value", () => {
    expect(blockerRefs("")).toEqual([]);
  });
});

describe("resolveRef", () => {
  const index = indexVault(PATHS);

  it("resolves a markdown link relative to the linking note", () => {
    const ref = { kind: "md" as const, target: "issues/591-a-bed-s-watering.md" };
    expect(resolveRef(ref, "wayfinder/garden/map.md", index)).toBe("wayfinder/garden/issues/591-a-bed-s-watering.md");
  });

  it("does not resolve a dangling markdown link to a same-named note elsewhere", () => {
    const ref = { kind: "md" as const, target: "../gone/map.md" };
    expect(resolveRef(ref, "wayfinder/garden/map.md", index)).toBeNull();
  });

  it("resolves a markdown link that climbs with ../ to a note that exists", () => {
    const ref = { kind: "md" as const, target: "../map.md" };
    expect(resolveRef(ref, "wayfinder/garden/issues/591-a-bed-s-watering.md", index)).toBe("wayfinder/garden/map.md");
  });

  it("resolves a percent-encoded markdown link to a note with a space in its name", () => {
    const ref = { kind: "md" as const, target: "Shared%20Name.md" };
    expect(resolveRef(ref, "notes/other.md", index)).toBe("notes/Shared Name.md");
  });

  it("does not throw on a malformed percent escape, and returns null for it", () => {
    const ref = { kind: "md" as const, target: "issues/%E0%A4%A.md" };
    expect(() => resolveRef(ref, "wayfinder/garden/map.md", index)).not.toThrow();
    expect(resolveRef(ref, "wayfinder/garden/map.md", index)).toBeNull();
  });

  it("resolves a bare file name by its unique basename, Obsidian's default link format", () => {
    const vault = indexVault(["a/one.md", "b/Two.md", "c/map.md", "d/map.md"]);
    expect(resolveRef({ kind: "md", target: "Two.md" }, "a/one.md", vault)).toBe("b/Two.md");
  });

  it("resolves a path from the vault's root when it is not one relative to the note", () => {
    const vault = indexVault(["a/one.md", "b/Two.md"]);
    expect(resolveRef({ kind: "md", target: "b/Two.md" }, "a/one.md", vault)).toBe("b/Two.md");
    expect(resolveRef({ kind: "md", target: "/b/Two.md" }, "a/one.md", vault)).toBe("b/Two.md");
  });

  it("resolves a note-relative path before a vault-root one", () => {
    const vault = indexVault(["a/one.md", "a/b/Two.md", "b/Two.md"]);
    expect(resolveRef({ kind: "md", target: "b/Two.md" }, "a/one.md", vault)).toBe("a/b/Two.md");
  });

  it("resolves an ambiguous bare file name to nothing, never to one of the notes it might be", () => {
    const vault = indexVault(["a/one.md", "c/map.md", "d/map.md"]);
    expect(resolveRef({ kind: "md", target: "map.md" }, "a/one.md", vault)).toBeNull();
  });

  it("does not look up a basename for a target with a folder in it", () => {
    const vault = indexVault(["a/one.md", "b/Two.md"]);
    expect(resolveRef({ kind: "md", target: "elsewhere/Two.md" }, "a/one.md", vault)).toBeNull();
  });

  it("resolves a wikilink by basename across the vault", () => {
    expect(resolveRef({ kind: "wiki", target: "map" }, "wayfinder/README.md", index)).toBe("wayfinder/garden/map.md");
  });

  it("resolves an ambiguous basename to the shortest path, once", () => {
    expect(resolveRef({ kind: "wiki", target: "Shared Name" }, "wayfinder/README.md", index)).toBe("notes/Shared Name.md");
  });

  it("resolves a number to the note whose basename starts with it", () => {
    expect(resolveRef({ kind: "number", target: "610" }, "wayfinder/garden/map.md", index)).toBe(
      "wayfinder/garden/issues/610-what-the-shed-needs.md",
    );
  });

  it("returns null for a dangling ref", () => {
    expect(resolveRef({ kind: "wiki", target: "Nothing Here" }, "wayfinder/README.md", index)).toBeNull();
    expect(resolveRef({ kind: "number", target: "999" }, "wayfinder/garden/map.md", index)).toBeNull();
  });

  it("gives a tag its own id", () => {
    expect(resolveRef({ kind: "tag", target: "design" }, "wayfinder/README.md", index)).toBe("tag:design");
  });
});
