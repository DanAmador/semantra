// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { readVault } from "../../../src/graph/vault/readVault";
import type { VaultFile } from "../../../src/graph/vault/vaultBundle";

import { loadVaultFixture } from "./loadVaultFixture";

const linksOf = (bundle: ReturnType<typeof readVault>, relation: string) =>
  bundle.links.filter((link) => link.relation === relation).map((link) => `${link.source} -> ${link.target}`);

const ISSUES = "garden/issues";
const T591 = `${ISSUES}/591-a-bed-s-watering-is-one-number-from-0-to-1.md`;
const T599 = `${ISSUES}/599-walk-the-garden-and-say-whether-the-paths-work.md`;
const T610 = `${ISSUES}/610-what-the-shed-needs-before-the-tool-library-opens.md`;
const T611 = `${ISSUES}/611-the-tool-library-lends-from-the-shed.md`;

describe("readVault, on the wayfinder vault", () => {
  const bundle = readVault("Second Brain", loadVaultFixture("wayfinder"));

  it("counts the notes and names the vault", () => {
    expect(bundle.vault).toMatchObject({ name: "Second Brain", format: "vault", notes: 6 });
    expect(bundle.vault.skipped).toBeUndefined();
    expect(bundle.nodes.filter((node) => node.kind !== "folder")).toHaveLength(6);
  });

  it("makes a node per note, per folder, and none per tag", () => {
    expect(bundle.nodes.some((node) => node.kind === "tag")).toBe(false);
    expect(bundle.nodes.filter((node) => node.kind === "folder").map((node) => node.path).sort()).toEqual([
      "garden",
      ISSUES,
    ]);
  });

  it("takes a ticket's kind from its Type line and its Status as a flat field", () => {
    const ticket = bundle.nodes.find((node) => node.path === T591)!;
    expect(ticket.kind).toBe("task");
    expect(ticket.status).toBe("resolved");
    expect(ticket.properties).toBeUndefined();
  });

  it("hangs every note off its folder with contains", () => {
    expect(linksOf(bundle, "contains").sort()).toEqual(
      [
        `garden -> ${ISSUES}`,
        "garden -> garden/map.md",
        `${ISSUES} -> ${T591}`,
        `${ISSUES} -> ${T599}`,
        `${ISSUES} -> ${T610}`,
        `${ISSUES} -> ${T611}`,
      ].sort(),
    );
  });

  it("reads the map's markdown links down into the issues that exist, and drops the rest", () => {
    const fromMap = linksOf(bundle, "links_to").filter((link) => link.startsWith("garden/map.md ->"));
    expect(fromMap.sort()).toEqual(
      [`garden/map.md -> ${T591}`, `garden/map.md -> ${T599}`, `garden/map.md -> ${T610}`, `garden/map.md -> ${T611}`].sort(),
    );
  });

  it("reads #NNN cross-references as refers_to", () => {
    expect(linksOf(bundle, "refers_to")).toContain(`${T610} -> ${T611}`);
  });

  it("reads Blocked by from the header field as blocked_by, and drops a number the vault lacks", () => {
    // 611 carries `Blocked by: 610` as a header line, which Task 1 lifts out of the body.
    expect(bundle.links.filter((link) => link.relation === "blocked_by" && link.source === T611)).toEqual([
      { source: T611, target: T610, relation: "blocked_by" },
    ]);
    // 599 carries `Blocked by: 596`, and ticket 596 is not in the vault.
    expect(bundle.links.filter((link) => link.relation === "blocked_by" && link.source === T599)).toEqual([]);
    expect(linksOf(bundle, "blocked_by")).toEqual([`${T611} -> ${T610}`]);
    for (const link of bundle.links.filter((entry) => entry.relation === "blocked_by")) {
      expect(bundle.nodes.some((node) => node.path === link.target)).toBe(true);
    }
  });

  it("groups every node by its top folder", () => {
    expect(new Set(bundle.nodes.map((node) => node.group))).toEqual(new Set(["", "garden"]));
    expect(bundle.nodes.find((node) => node.path === "README.md")!.group).toBe("");
    expect(bundle.nodes.find((node) => node.path === T610)!.group).toBe("garden");
  });

  it("leaves every link between nodes that exist", () => {
    const ids = new Set(bundle.nodes.map((node) => node.path));
    expect(bundle.links.length).toBeGreaterThan(0);
    expect(bundle.links.every((link) => ids.has(link.source) && ids.has(link.target))).toBe(true);
  });

  it("stores no embedding", () => {
    expect(bundle.embedding).toBeUndefined();
  });
});

describe("readVault, on a wikilink vault", () => {
  const bundle = readVault("Wikilinks", loadVaultFixture("wikilinks"));

  it("makes a tag node per tag and links notes to it", () => {
    expect(bundle.nodes.filter((node) => node.kind === "tag").map((node) => node.path).sort()).toEqual([
      "tag:design",
      "tag:graph",
      "tag:graph/theory",
    ]);
    expect(linksOf(bundle, "tagged").sort()).toEqual(["index.md -> tag:design", "index.md -> tag:graph/theory"]);
  });

  it("puts a nested tag under its parent tag, minting the parent no note carries", () => {
    expect(linksOf(bundle, "contains").filter((link) => link.startsWith("tag:"))).toEqual(["tag:graph -> tag:graph/theory"]);
    expect(linksOf(bundle, "tagged")).not.toContain("index.md -> tag:graph");
  });

  it("reads wikilinks, aliases and embeds", () => {
    expect(linksOf(bundle, "links_to")).toContain("index.md -> Alpha.md");
    expect(linksOf(bundle, "links_to")).toContain("index.md -> deep/Beta.md");
    expect(linksOf(bundle, "embeds")).toEqual(["index.md -> Alpha.md"]);
  });

  it("drops a dangling wikilink instead of minting a node", () => {
    expect(bundle.nodes.some((node) => node.label === "Nothing Here")).toBe(false);
    expect(linksOf(bundle, "links_to").some((link) => link.includes("Nothing Here"))).toBe(false);
    expect(linksOf(bundle, "links_to")).toContain("Alpha.md -> index.md");
  });

  it("resolves an ambiguous basename to the shortest path, with one edge", () => {
    expect(linksOf(bundle, "links_to").filter((link) => link === "index.md -> Alpha.md")).toHaveLength(1);
    expect(linksOf(bundle, "links_to").some((link) => link.endsWith("deep/Alpha.md"))).toBe(false);
  });

  it("never links a note to itself", () => {
    expect(bundle.links.length).toBeGreaterThan(0);
    expect(bundle.links.every((link) => link.source !== link.target)).toBe(true);
  });
});

describe("readVault, on small hand-made inputs", () => {
  const file = (path: string, text: string): VaultFile => ({ path, text, modified: 1, size: text.length });

  it("lets a note's own key never overwrite a node's own field", () => {
    const bundle = readVault("v", [file("a.md", "---\npath: elsewhere\nkind_of: x\n---\n\nBody.")]);
    const node = bundle.nodes.find((entry) => entry.label === "a")!;
    expect(node.path).toBe("a.md");
    expect(node.note_path).toBe("elsewhere");
  });

  it("ignores non-markdown files", () => {
    const bundle = readVault("v", [file("a.md", "# A"), file("img.png", "binary")]);
    expect(bundle.vault.notes).toBe(1);
    expect(bundle.nodes.map((node) => node.path)).toEqual(["a.md"]);
  });

  it("does not double a blocker written both in the header and in the body", () => {
    const bundle = readVault("v", [
      // The header line is lifted into the `blocked_by` field; the body line is read by the body scan.
      file("1-a.md", "# A\nBlocked by: 2\n\nProse\n\nBlocked by: 2"),
      file("2-b.md", "# B"),
    ]);
    expect(linksOf(bundle, "blocked_by")).toEqual(["1-a.md -> 2-b.md"]);
  });

  it("does not let a note's Type claim a folder's or a tag's kind, and keeps its type field as written", () => {
    const bundle = readVault("v", [file("a.md", "# A\nType: folder\n\nBody."), file("b.md", "# B\nType: tag\n\nBody.")]);
    const a = bundle.nodes.find((node) => node.path === "a.md")!;
    const b = bundle.nodes.find((node) => node.path === "b.md")!;
    expect([a.kind, a.type]).toEqual(["note", "folder"]);
    expect([b.kind, b.type]).toEqual(["note", "tag"]);
    expect(bundle.nodes.filter((node) => node.kind === "folder" || node.kind === "tag")).toEqual([]);
  });

  it("reads a path given twice once, from the last file with it", () => {
    const bundle = readVault("v", [file("a.md", "# First"), file("b.md", "# B"), file("a.md", "# Last")]);
    expect(bundle.vault.notes).toBe(2);
    expect(bundle.nodes.filter((node) => node.path === "a.md").map((node) => node.label)).toEqual(["Last"]);
  });

  it("reads a ticket's frontmatter blocked_by wikilinks as blocked_by, by path, and drops one the vault lacks", () => {
    const issues = "wayfinder/issues";
    const files = [
      file(`${issues}/028 Tags.md`, "# Tags"),
      file(`${issues}/029 Search.md`, "# Search"),
      file(
        `${issues}/030 Graph.md`,
        [
          "---",
          "blocked_by:",
          `  - "[[${issues}/029 Search|029]]"`,
          `  - "[[${issues}/028 Tags|028]]"`,
          `  - "[[${issues}/099 Not in the vault|099]]"`,
          "---",
          "# Graph",
        ].join("\n"),
      ),
    ];
    const bundle = readVault("V", files);
    expect(bundle.links.filter((link) => link.relation === "blocked_by")).toEqual([
      { source: `${issues}/030 Graph.md`, target: `${issues}/029 Search.md`, relation: "blocked_by" },
      { source: `${issues}/030 Graph.md`, target: `${issues}/028 Tags.md`, relation: "blocked_by" },
    ]);
  });
});
