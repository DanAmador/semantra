// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { noteDigest } from "../../../src/graph/vault/embedding/passages";
import { readObsidianIndex } from "../../../src/graph/vault/readObsidianIndex";
import { readVault } from "../../../src/graph/vault/readVault";
import type { VaultBundle, VaultFile } from "../../../src/graph/vault/vaultBundle";
import type { IndexedNote, VaultIndexSnapshot } from "../../../src/graph/vault/vaultIndex";

/**
 * Ticket 053: the CLI reads a vault from files (`readVault`) and the plugin from Obsidian's metadata
 * cache (`readObsidianIndex`). On the same vault they must give the same labels and the same `links_to`
 * and `blocked_by` edges. The files and the snapshot below are one small vault written twice: the
 * snapshot is what Obsidian would hand over for it (the frontmatter YAML parsed, so no quotes; the
 * `frontmatterLinks` each resolved and keyed by their property, `blocked_by.0` for a list item).
 */
const ISSUES = "wayfinder/semantra/plugin-release/issues";
const MAP = "wayfinder/semantra/plugin-release/map.md";
const TICKET = `${ISSUES}/053 Reader parity.md`;
const SINGLE = `${ISSUES}/054 Single quotes.md`;

const TICKET_TEXT = [
  "---",
  'title: "Readers agree: quoted values unquoted, and wikilinks as links"',
  "status: Project.InProgress",
  'map: "[[wayfinder/semantra/plugin-release/map|Map: Obsidian plugin release]]"',
  "blocked_by:",
  `  - "[[${ISSUES}/029 Search|029]]"`,
  `  - "[[${ISSUES}/028 Tags|028]]"`,
  "related:",
  '  - "[[028 Tags|the tags ticket]]"',
  "  - '[[029 Search#Heading]]'",
  '  - "[[029 Search#^blk]]"',
  '  - "[[A note that is not in the vault]]"',
  "tags:",
  "  - project/semantra",
  "---",
  "A body with no heading, so the title labels the note.",
  "",
  "It links to [[028 Tags]] too.",
].join("\n");

const SINGLE_TEXT = ["---", "title: 'It''s a single-quoted title'", "---", "Body."].join("\n");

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

const files: VaultFile[] = [
  file(MAP, "# Map: Obsidian plugin release"),
  file(`${ISSUES}/028 Tags.md`, "# Tags"),
  file(`${ISSUES}/029 Search.md`, "# Search\n\nA paragraph. ^blk"),
  file(TICKET, TICKET_TEXT),
  file(SINGLE, SINGLE_TEXT),
];

const snapshot: VaultIndexSnapshot = {
  name: "V",
  notes: [
    note(MAP, "# Map: Obsidian plugin release"),
    note(`${ISSUES}/028 Tags.md`, "# Tags"),
    note(`${ISSUES}/029 Search.md`, "# Search\n\nA paragraph. ^blk"),
    note(TICKET, TICKET_TEXT, {
      frontmatter: {
        title: "Readers agree: quoted values unquoted, and wikilinks as links",
        status: "Project.InProgress",
        map: "[[wayfinder/semantra/plugin-release/map|Map: Obsidian plugin release]]",
        blocked_by: [`[[${ISSUES}/029 Search|029]]`, `[[${ISSUES}/028 Tags|028]]`],
        related: ["[[028 Tags|the tags ticket]]", "[[029 Search#Heading]]", "[[029 Search#^blk]]", "[[A note that is not in the vault]]"],
        tags: ["project/semantra"],
      },
      tags: ["#project/semantra"],
      refs: [
        // `cache.links`: the body's [[028 Tags]].
        { kind: "link", target: `${ISSUES}/028 Tags.md` },
        // `cache.frontmatterLinks`, resolved by Obsidian: the one to a note that is not there is left out.
        { kind: "link", target: MAP, key: "map" },
        { kind: "link", target: `${ISSUES}/029 Search.md`, key: "blocked_by.0" },
        { kind: "link", target: `${ISSUES}/028 Tags.md`, key: "blocked_by.1" },
        { kind: "link", target: `${ISSUES}/028 Tags.md`, key: "related.0" },
        { kind: "link", target: `${ISSUES}/029 Search.md`, subpath: "#Heading", key: "related.1" },
        { kind: "link", target: `${ISSUES}/029 Search.md`, subpath: "#^blk", key: "related.2" },
      ],
    }),
    note(SINGLE, SINGLE_TEXT, { frontmatter: { title: "It's a single-quoted title" } }),
  ],
};

const edges = (bundle: VaultBundle): string[] =>
  bundle.links
    .filter((link) => ["links_to", "links_to_block", "blocked_by", "related", "property"].includes(link.relation))
    .map((link) => `${link.source} -${link.relation}${link.block ? `#^${link.block}` : ""}-> ${link.target}`)
    .sort();

const labels = (bundle: VaultBundle): Record<string, string> =>
  Object.fromEntries(bundle.nodes.filter((node) => node.kind !== "folder" && node.kind !== "tag").map((node) => [node.path, node.label]));

describe("readVault and readObsidianIndex on one vault (ticket 053)", () => {
  const fromFiles = readVault("V", files);
  const fromObsidian = readObsidianIndex(snapshot);

  it("label a note with no heading by its title with the YAML quotes gone", () => {
    expect(labels(fromFiles)).toEqual(labels(fromObsidian));
    expect(labels(fromFiles)[TICKET]).toBe("Readers agree: quoted values unquoted, and wikilinks as links");
    expect(labels(fromFiles)[SINGLE]).toBe("It's a single-quoted title");
  });

  it("make the same links_to, links_to_block and blocked_by edges", () => {
    expect(edges(fromFiles)).toEqual(edges(fromObsidian));
  });

  it("read the map as a property link, related wikilinks as related, the body's as links_to, and a heading or block subpath as the body's do", () => {
    expect(edges(fromFiles)).toEqual(
      [
        `${TICKET} -property-> ${MAP}`,
        `${TICKET} -links_to-> ${ISSUES}/028 Tags.md`,
        `${TICKET} -related-> ${ISSUES}/028 Tags.md`,
        `${TICKET} -related-> ${ISSUES}/029 Search.md`,
        `${TICKET} -links_to_block#^blk-> ${ISSUES}/029 Search.md`,
        `${TICKET} -blocked_by-> ${ISSUES}/029 Search.md`,
        `${TICKET} -blocked_by-> ${ISSUES}/028 Tags.md`,
      ].sort(),
    );
  });

  it("keep a blocked_by wikilink as blocked_by only, with no links_to beside it, in either reader", () => {
    const text = ["---", "blocked_by:", `  - "[[${ISSUES}/029 Search|029]]"`, "---", "# Only blocked"].join("\n");
    const only = `${ISSUES}/060 Only blocked.md`;
    const filesOnly = [file(`${ISSUES}/029 Search.md`, "# Search"), file(only, text)];
    const snapshotOnly: VaultIndexSnapshot = {
      name: "V",
      notes: [
        note(`${ISSUES}/029 Search.md`, "# Search"),
        note(only, text, {
          frontmatter: { blocked_by: [`[[${ISSUES}/029 Search|029]]`] },
          refs: [{ kind: "link", target: `${ISSUES}/029 Search.md`, key: "blocked_by.0" }],
        }),
      ],
    };
    const expected = [`${only} -blocked_by-> ${ISSUES}/029 Search.md`];
    expect(edges(readVault("V", filesOnly))).toEqual(expected);
    expect(edges(readObsidianIndex(snapshotOnly))).toEqual(expected);
  });

  it("give a header line's wikilink the same edge in both readers: links_to under an unknown key, blocked_by only under a blocker key (ticket 055)", () => {
    const text = ["# N", "Parent: [[B]]", "Blocked by: [[C]]", "", "The body links [[C]] too."].join("\n");
    const filesHeader = [file("B.md", "# B"), file("C.md", "# C"), file("N.md", text)];
    // Obsidian lists a header line's link among the body's `cache.links`, keyless, in document order.
    const snapshotHeader: VaultIndexSnapshot = {
      name: "V",
      notes: [
        note("B.md", "# B"),
        note("C.md", "# C"),
        note("N.md", text, {
          refs: [
            { kind: "link", target: "B.md" },
            { kind: "link", target: "C.md" },
            { kind: "link", target: "C.md" },
          ],
        }),
      ],
    };
    const expected = ["N.md -blocked_by-> C.md", "N.md -links_to-> B.md", "N.md -links_to-> C.md"];
    expect(edges(readVault("V", filesHeader))).toEqual(expected);
    expect(edges(readObsidianIndex(snapshotHeader))).toEqual(expected);
  });

  it("keep the block id of a property's link over the body's, as both link the same note's blocks (ticket 053)", () => {
    const text = ["---", 'related: "[[B#^fm]]"', "---", "# A", "", "See [[B#^body]]."].join("\n");
    const filesBlocks = [file("B.md", "# B\n\nOne. ^fm\n\nTwo. ^body"), file("A.md", text)];
    // Obsidian's `frontmatterLinks` come first in the plugin's refs, as a property comes before the body.
    const refs: IndexedNote["refs"] = [
      { kind: "link", target: "B.md", subpath: "#^fm", key: "related" },
      { kind: "link", target: "B.md", subpath: "#^body" },
    ];
    const snapshotBlocks: VaultIndexSnapshot = {
      name: "V",
      notes: [note("B.md", "# B\n\nOne. ^fm\n\nTwo. ^body"), note("A.md", text, { frontmatter: { related: "[[B#^fm]]" }, refs })],
    };
    const expected = ["A.md -links_to_block#^fm-> B.md"];
    expect(edges(readVault("V", filesBlocks))).toEqual(expected);
    expect(edges(readObsidianIndex(snapshotBlocks))).toEqual(expected);
  });

  it("label a note by its title without the trailing YAML comment, where Obsidian's parsed value has none (ticket 053)", () => {
    const text = "---\ntitle: My note # draft\nblocked_by:   # omitted when there are none\n---\nBody.";
    const fromText = readVault("V", [file("N.md", text)]);
    const fromCache = readObsidianIndex({ name: "V", notes: [note("N.md", text, { frontmatter: { title: "My note", blocked_by: null } })] });
    expect(labels(fromText)).toEqual({ "N.md": "My note" });
    expect(labels(fromCache)).toEqual(labels(fromText));
  });

  it("give a note labelled by its quoted title the digest of the unquoted label, which is what the vector index keys on", () => {
    expect(noteDigest(TICKET, TICKET_TEXT)).toBe(noteDigest(TICKET, TICKET_TEXT.replace(/^title: "(.*)"$/m, "title: $1")));
  });
});
