// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { readObsidianIndex } from "../../../src/graph/vault/readObsidianIndex";
import { readVault } from "../../../src/graph/vault/readVault";
import type { VaultFile } from "../../../src/graph/vault/vaultBundle";
import type { IndexedNote, VaultIndexSnapshot } from "../../../src/graph/vault/vaultIndex";

import { canonical, fakeIndexSnapshot } from "./fakeIndex";
import { loadVaultFixture } from "./loadVaultFixture";

const file = (path: string, text: string): VaultFile => ({ path, text, modified: 1, size: text.length });
const note = (path: string, text: string, extra: Partial<IndexedNote> = {}): IndexedNote => ({
  path,
  text,
  modified: 1,
  size: text.length,
  refs: [],
  tags: [],
  ...extra,
});

describe("readObsidianIndex gives the bundle readVault gives", () => {
  for (const fixture of ["wayfinder", "wikilinks", "canvas"]) {
    it(`on the ${fixture} vault`, () => {
      const files = loadVaultFixture(fixture);
      expect(canonical(readObsidianIndex(fakeIndexSnapshot("Second Brain", files)))).toEqual(
        canonical(readVault("Second Brain", files)),
      );
    });
  }

  it("when Obsidian hands over the frontmatter it parsed from the same text", () => {
    const files = loadVaultFixture("wikilinks");
    const snapshot = fakeIndexSnapshot("Second Brain", files);
    const index = snapshot.notes.find((entry) => entry.path === "index.md")!;
    index.frontmatter = { title: "Index", type: "hub" };
    expect(canonical(readObsidianIndex(snapshot))).toEqual(canonical(readVault("Second Brain", files)));
  });
});

describe("readObsidianIndex and readVault give one tag graph", () => {
  const tagGraph = (bundle: ReturnType<typeof readVault>) => ({
    tags: bundle.nodes.filter((node) => node.kind === "tag").map((node) => node.path).sort(),
    links: bundle.links
      .filter((link) => link.relation === "tagged" || link.source.startsWith("tag:"))
      .map((link) => `${link.source} -${link.relation}-> ${link.target}`)
      .sort(),
  });

  it("from frontmatter tags in each form, inline tags and nested names", () => {
    const listed = "---\ntags:\n  - wiki/topic\n  - project/homestudio\n  - homestudio/text-cuts\n---\n# Listed\n\nAlso #design.";
    const flow = "---\ntags: [\"#alpha\", beta]\n---\n# Flow";
    const plain = "---\ntags: gamma, homestudio\n---\n# Plain";
    const fromText = readVault("V", [file("listed.md", listed), file("flow.md", flow), file("plain.md", plain)]);
    // What Obsidian's metadataCache and getAllTags hand the plugin for the same three notes.
    const fromIndex = readObsidianIndex({
      name: "V",
      notes: [
        note("listed.md", listed, {
          frontmatter: { tags: ["wiki/topic", "project/homestudio", "homestudio/text-cuts"] },
          tags: ["#wiki/topic", "#project/homestudio", "#homestudio/text-cuts", "#design"],
        }),
        note("flow.md", flow, { frontmatter: { tags: ["#alpha", "beta"] }, tags: ["#alpha", "#beta"] }),
        note("plain.md", plain, { frontmatter: { tags: "gamma, homestudio" }, tags: ["#gamma", "#homestudio"] }),
      ],
    });
    expect(tagGraph(fromText)).toEqual(tagGraph(fromIndex));
    expect(tagGraph(fromText)).toEqual({
      tags: [
        "tag:alpha",
        "tag:beta",
        "tag:design",
        "tag:gamma",
        "tag:homestudio",
        "tag:homestudio/text-cuts",
        "tag:project",
        "tag:project/homestudio",
        "tag:wiki",
        "tag:wiki/topic",
      ],
      links: [
        "flow.md -tagged-> tag:alpha",
        "flow.md -tagged-> tag:beta",
        "listed.md -tagged-> tag:design",
        "listed.md -tagged-> tag:homestudio/text-cuts",
        "listed.md -tagged-> tag:project/homestudio",
        "listed.md -tagged-> tag:wiki/topic",
        "plain.md -tagged-> tag:gamma",
        "plain.md -tagged-> tag:homestudio",
        "tag:homestudio -contains-> tag:homestudio/text-cuts",
        "tag:project -contains-> tag:project/homestudio",
        "tag:wiki -contains-> tag:wiki/topic",
      ],
    });
  });
});

describe("readObsidianIndex, where it means what Obsidian means", () => {
  it("joins a frontmatter list into a field, and tags from frontmatter make tag nodes", () => {
    const text = "---\ntags: [alpha, beta]\n---\n# Note\n\nBody.";
    const snapshot: VaultIndexSnapshot = {
      name: "V",
      notes: [note("n.md", text, { frontmatter: { tags: ["alpha", "beta"] }, tags: ["#alpha", "beta"] })],
    };
    const fromIndex = readObsidianIndex(snapshot);
    expect(fromIndex.nodes.find((node) => node.path === "n.md")!.tags).toBe("alpha, beta");
    expect(fromIndex.links.filter((link) => link.relation === "tagged").map((link) => link.target)).toEqual([
      "tag:alpha",
      "tag:beta",
    ]);
  });

  it("reads a tag with its '#' and a bare tag as one tag node", () => {
    const bundle = readObsidianIndex({
      name: "V",
      notes: [note("n.md", "# N\n\nBody.", { tags: ["#x", "x"] })],
    });
    expect(bundle.links.filter((link) => link.relation === "tagged")).toEqual([
      { source: "n.md", target: "tag:x", relation: "tagged" },
    ]);
    expect(bundle.nodes.filter((node) => node.kind === "tag").map((node) => node.path)).toEqual(["tag:x"]);
  });

  it("keeps a link Obsidian resolved through an alias (readVault drops it)", () => {
    const a = "# A\n\nSee [[Ally]].";
    const b = "---\naliases: Ally\n---\n# B";
    const fromIndex = readObsidianIndex({
      name: "V",
      notes: [
        note("a.md", a, { refs: [{ kind: "link", target: "b.md" }] }),
        note("b.md", b, { frontmatter: { aliases: "Ally" } }),
      ],
    });
    expect(fromIndex.links).toContainEqual({ source: "a.md", target: "b.md", relation: "links_to" });
    expect(readVault("V", [file("a.md", a), file("b.md", b)]).links.some((link) => link.relation === "links_to")).toBe(
      false,
    );
  });

  it("keeps a link written in frontmatter, which Obsidian indexes and the body scan never sees, and readVault reads it too (ticket 053)", () => {
    const a = '---\nrelated: "[[b]]"\n---\n# A\n\nBody.';
    const fromIndex = readObsidianIndex({
      name: "V",
      notes: [
        note("a.md", a, { refs: [{ kind: "link", target: "b.md", key: "related" }], frontmatter: { related: "[[b]]" } }),
        note("b.md", "# B"),
      ],
    });
    expect(fromIndex.links).toContainEqual({ source: "a.md", target: "b.md", relation: "related" });
    expect(readVault("V", [file("a.md", a), file("b.md", "# B")]).links).toContainEqual({
      source: "a.md",
      target: "b.md",
      relation: "related",
    });
  });

  it("takes Obsidian's choice where a basename is ambiguous, and the browser's shortest path where readVault reads", () => {
    const a = "# A\n\nSee [[map]].";
    const fromIndex = readObsidianIndex({
      name: "V",
      notes: [
        note("a.md", a, { refs: [{ kind: "link", target: "y/map.md" }] }),
        note("x/map.md", "# X"),
        note("y/map.md", "# Y"),
      ],
    });
    expect(fromIndex.links).toContainEqual({ source: "a.md", target: "y/map.md", relation: "links_to" });
    const fromText = readVault("V", [file("a.md", a), file("x/map.md", "# X"), file("y/map.md", "# Y")]);
    expect(fromText.links).toContainEqual({ source: "a.md", target: "x/map.md", relation: "links_to" });
  });

  describe("a blocker wikilink with two notes of one file name (ticket 056)", () => {
    const edgesOf = (bundle: ReturnType<typeof readObsidianIndex>, relation: string) =>
      bundle.links.filter((link) => link.relation === relation).map((link) => `${link.source} -> ${link.target}`).sort();
    const others = [note("x/map.md", "# X"), note("y/map.md", "# Y")];

    it("links a header line's blocker to the note Obsidian resolved, and keeps the body's link a links_to", () => {
      const text = "# A\nBlocked by: [[map]]\n\nBody [[map]].";
      const bundle = readObsidianIndex({
        name: "V",
        notes: [
          // Obsidian lists the header line's link first, keyless, then the body's: both the second-folder note.
          note("a.md", text, {
            refs: [
              { kind: "link", target: "y/map.md" },
              { kind: "link", target: "y/map.md" },
            ],
          }),
          ...others,
        ],
      });
      expect(edgesOf(bundle, "blocked_by")).toEqual(["a.md -> y/map.md"]);
      expect(edgesOf(bundle, "links_to")).toEqual(["a.md -> y/map.md"]);
    });

    it("links a frontmatter blocked_by list to the notes Obsidian resolved, in order", () => {
      const text = '---\nblocked_by:\n  - "[[map]]"\n  - "[[x/map]]"\n---\n# A';
      const bundle = readObsidianIndex({
        name: "V",
        notes: [
          note("a.md", text, {
            frontmatter: { blocked_by: ["[[map]]", "[[x/map]]"] },
            refs: [
              { kind: "link", target: "y/map.md", key: "blocked_by.0" },
              { kind: "link", target: "x/map.md", key: "blocked_by.1" },
            ],
          }),
          ...others,
        ],
      });
      expect(edgesOf(bundle, "blocked_by")).toEqual(["a.md -> x/map.md", "a.md -> y/map.md"]);
      expect(edgesOf(bundle, "links_to")).toEqual([]);
    });

    it("falls back to core's resolver for a header blocker the snapshot has no ref for, and for a number", () => {
      const bundle = readObsidianIndex({
        name: "V",
        notes: [note("a.md", "# A\nBlocked by: [[map]], #012"), note("012-t.md", "# T"), ...others],
      });
      expect(edgesOf(bundle, "blocked_by")).toEqual(["a.md -> 012-t.md", "a.md -> x/map.md"]);
    });

    it("leaves readVault with the shortest path, as Obsidian picks a bare name when nothing is closer", () => {
      const bundle = readVault("V", [file("a.md", "# A\nBlocked by: [[map]]"), file("x/map.md", "# X"), file("y/map.md", "# Y")]);
      expect(edgesOf(bundle, "blocked_by")).toEqual(["a.md -> x/map.md"]);
    });
  });

  it("makes an embed an embeds link, and drops a target that is no readable note", () => {
    const bundle = readObsidianIndex({
      name: "V",
      notes: [
        note("a.md", "# A", {
          refs: [
            { kind: "embed", target: "b.md" },
            { kind: "link", target: "img.png" },
            { kind: "link", target: "gone.md" },
          ],
        }),
        note("b.md", "# B"),
      ],
    });
    expect(bundle.links.filter((link) => link.relation !== "contains")).toEqual([
      { source: "a.md", target: "b.md", relation: "embeds" },
    ]);
  });

  it("lets a header line win over the same frontmatter key, and reads scalars as text", () => {
    const text = "---\nstatus: open\n---\n# T\nStatus: resolved\n\nBody.";
    const bundle = readObsidianIndex({
      name: "V",
      notes: [
        note("t.md", text, {
          frontmatter: {
            status: "open",
            rank: 3,
            done: false,
            position: { start: 0 },
            nested: { a: 1 },
            empty: null,
            type: "Task",
          },
        }),
      ],
    });
    const node = bundle.nodes.find((entry) => entry.path === "t.md")!;
    expect(node).toMatchObject({ status: "resolved", rank: "3", done: "false", kind: "task", label: "T" });
    expect(node).not.toHaveProperty("position");
    expect(node).not.toHaveProperty("nested");
    expect(node).not.toHaveProperty("empty");
  });

  it("still reads our extras from the text: #NNN references and Blocked by lines", () => {
    const bundle = readObsidianIndex({
      name: "V",
      notes: [note("issues/610-a.md", "# A\nBlocked by: 611\n\nSee #611."), note("issues/611-b.md", "# B")],
    });
    expect(bundle.links.filter((link) => link.relation !== "contains")).toEqual(
      expect.arrayContaining([
        { source: "issues/610-a.md", target: "issues/611-b.md", relation: "refers_to" },
        { source: "issues/610-a.md", target: "issues/611-b.md", relation: "blocked_by" },
      ]),
    );
  });
});

describe("a ticket's blocked_by wikilinks", () => {
  it("are blockers in both producers: the plugin's frontmatter list is joined, and read the same way", () => {
    const text = ["---", "blocked_by:", '  - "[[issues/029 Search|029]]"', "---", "# Graph"].join("\n");
    const files = [file("issues/029 Search.md", "# Search"), file("issues/030 Graph.md", text)];
    const fromFolder = readVault("V", files);
    const fromObsidian = readObsidianIndex({
      name: "V",
      notes: [note("issues/029 Search.md", "# Search"), note("issues/030 Graph.md", text, { frontmatter: { blocked_by: ["[[issues/029 Search|029]]"] } })],
    });
    const expected = { source: "issues/030 Graph.md", target: "issues/029 Search.md", relation: "blocked_by" };
    expect(fromFolder.links).toContainEqual(expected);
    expect(fromObsidian.links).toContainEqual(expected);
  });
});

describe("embeds and block references (ticket 015)", () => {
  const a = "# A\n\nSee [[B#^p1]], [[B#Heading]], [b](B.md#^p2) and ![img](B.md).";
  const b = "# B\n\nA paragraph. ^p1";
  const links = (bundle: ReturnType<typeof readVault>) => bundle.links.filter((link) => link.relation !== "contains");

  it("readVault reads a markdown embed and block references", () => {
    // One edge per note pair and relation (R22): the first block reference in the note's text wins,
    // in document order whatever the kind of link, so it is p1 (the wikilink comes before the markdown link).
    expect(links(readVault("V", [file("A.md", a), file("B.md", b)]))).toEqual(
      expect.arrayContaining([
        { source: "A.md", target: "B.md", relation: "links_to_block", block: "p1" },
        { source: "A.md", target: "B.md", relation: "links_to" },
        { source: "A.md", target: "B.md", relation: "embeds" },
      ]),
    );
    expect(links(readVault("V", [file("A.md", a), file("B.md", b)]))).toHaveLength(3);
  });

  it("readObsidianIndex gives the same from Obsidian's refs", () => {
    const files = [file("A.md", a), file("B.md", b)];
    const fromText = readVault("V", files);
    const fromIndex = readObsidianIndex(fakeIndexSnapshot("V", files));
    expect(canonical(fromIndex)).toEqual(canonical(fromText));
  });

  it("keeps the first block id in document order in both producers, whichever kind of link comes first", () => {
    const b2 = "# B\n\nOne. ^p1\n\nTwo. ^p2";
    for (const [text, expected] of [
      ["[[B#^p1]] then [x](B.md#^p2)", "p1"],
      ["[x](B.md#^p2) then [[B#^p1]]", "p2"],
      ["[[B#^p2]] then [[B#^p1]] then [x](B.md#^p1)", "p2"],
    ] as const) {
      const files = [file("A.md", `# A\n\n${text}`), file("B.md", b2)];
      const fromText = readVault("V", files);
      const fromIndex = readObsidianIndex(fakeIndexSnapshot("V", files));
      const block = (bundle: typeof fromText) => bundle.links.find((link) => link.relation === "links_to_block")?.block;
      expect(block(fromText), text).toBe(expected);
      expect(block(fromIndex), text).toBe(expected);
      expect(canonical(fromIndex)).toEqual(canonical(fromText));
    }
  });

  it("readObsidianIndex reads a block reference from a ref's subpath, and a heading subpath as a plain link", () => {
    const snapshot: VaultIndexSnapshot = {
      name: "V",
      notes: [
        note("A.md", "# A", {
          refs: [
            { kind: "link", target: "B.md", subpath: "#^p1" },
            { kind: "link", target: "C.md", subpath: "#Heading" },
            { kind: "embed", target: "C.md", subpath: "#^e1" },
          ],
        }),
        note("B.md", "# B"),
        note("C.md", "# C"),
      ],
    };
    expect(readObsidianIndex(snapshot).links.filter((link) => link.relation !== "contains")).toEqual([
      { source: "A.md", target: "B.md", relation: "links_to_block", block: "p1" },
      { source: "A.md", target: "C.md", relation: "links_to" },
      { source: "A.md", target: "C.md", relation: "embeds" },
    ]);
  });
});

describe("readObsidianIndex, Canvas files", () => {
  it("names a canvas that is not JSON as skipped, from the snapshot as from the files", () => {
    const bad = { path: "bad.canvas", text: "{", modified: 1, size: 1 };
    const bundle = readObsidianIndex({ name: "V", notes: [note("n.md", "# N")], canvases: [bad] });
    expect(bundle.vault).toMatchObject({ notes: 1, skipped: ["bad.canvas"] });
    expect(bundle.nodes.some((node) => node.kind === "canvas")).toBe(false);
  });

  it("leaves a card on a note that is not readable out, and keeps the folder tree of a canvas in a folder", () => {
    const text = JSON.stringify({ nodes: [{ id: "a", type: "file", file: "gone.md" }, { id: "b", type: "text", text: "Hi" }], edges: [] });
    const bundle = readObsidianIndex({ name: "V", notes: [], canvases: [{ path: "boards/b.canvas", text, modified: 1, size: text.length }] });
    expect(bundle.nodes.map((node) => node.path)).toEqual(["boards/b.canvas", "boards/b.canvas#b", "boards"]);
    expect(bundle.links).toEqual([
      { source: "boards/b.canvas", target: "boards/b.canvas#b", relation: "on_canvas" },
      { source: "boards", target: "boards/b.canvas", relation: "contains" },
    ]);
  });
});

describe("readObsidianIndex reads a note's created date", () => {
  const nodeOf = (extra: Partial<IndexedNote>) =>
    readObsidianIndex({ name: "V", notes: [note("n.md", "# N", { created: 5, ...extra })] }).nodes.find((n) => n.path === "n.md")!;

  it("from the file's creation time", () => {
    expect(nodeOf({}).created).toBe(5);
  });

  it("and lets a frontmatter created win", () => {
    expect(nodeOf({ frontmatter: { created: "2024-01-02" } }).created).toBe("2024-01-02");
  });
});
