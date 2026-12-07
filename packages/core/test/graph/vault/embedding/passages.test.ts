// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import {
  decodeInt8,
  embeddableNotes,
  embeddableText,
  encodeInt8,
  fileDigest,
  fnv1a64,
  meanNormalised,
  noteDigest,
  passagesOf,
  vaultPath,
} from "../../../../src/graph/vault/embedding/passages";
import type { VaultBundle, VaultFile } from "../../../../src/graph/vault/vaultBundle";
import { MAX_NOTE_BYTES } from "../../../../src/graph/vault/walkRules";

/** FNV-1a 64 over UTF-8, the slow and obvious way, to check the limb arithmetic against. */
const fnvReference = (text: string): string => {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
};

describe("fnv1a64", () => {
  it("gives the published test vectors, which ticket 026 pins", () => {
    expect(fnv1a64("")).toBe("cbf29ce484222325");
    expect(fnv1a64("a")).toBe("af63dc4c8601ec8c");
    expect(fnv1a64("foobar")).toBe("85944171f73967e8");
    expect(fnv1a64("\u00e9")).toBe("0ac21707b7181e01");
  });

  it("equals the BigInt reference on random text, UTF-8 beyond ASCII included", () => {
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    for (let round = 0; round < 300; round += 1) {
      const text = Array.from({ length: next() % 80 }, () => String.fromCodePoint(next() % 0x2ff || 0x20)).join("");
      expect(fnv1a64(text)).toBe(fnvReference(text));
    }
  });
});

describe("passagesOf", () => {
  it("splits a long note at paragraph boundaries", () => {
    const text = `${"word ".repeat(250)}\n\n${"other ".repeat(250)}`;
    const passages = passagesOf(text, 200);
    expect(passages.length).toBeGreaterThan(1);
    expect(passages.every((passage) => passage.split(/\s+/).filter(Boolean).length <= 200)).toBe(true);
  });

  it("gives a short note one passage", () => {
    expect(passagesOf("Just a line.")).toEqual(["Just a line."]);
  });

  it("gives an empty note no passages", () => {
    expect(passagesOf("   \n\n  ")).toEqual([]);
  });

  it("cuts a single paragraph longer than a passage, so the model never truncates the tail", () => {
    const passages = passagesOf("word ".repeat(450).trim(), 200);
    expect(passages.map((passage) => passage.split(/\s+/).length)).toEqual([200, 200, 50]);
  });

  it("packs whole paragraphs into a passage up to the word limit (chunker 1, pinned)", () => {
    const paragraph = (name: string, words: number) => Array.from({ length: words }, (_, index) => `${name}${index}`).join(" ");
    const text = [paragraph("a", 120), paragraph("b", 70), paragraph("c", 90), "short one", paragraph("d", 250)].join("\n\n");
    const passages = passagesOf(text);
    expect(passages.map((passage) => passage.split(/\s+/).length)).toEqual([190, 92, 200, 50]);
    expect(passages[0]).toBe(`${paragraph("a", 120)}\n\n${paragraph("b", 70)}`);
    expect(passages[1]).toBe(`${paragraph("c", 90)}\n\nshort one`);
  });
});

describe("encodeInt8 and decodeInt8", () => {
  it("writes each value as a signed byte scaled by 127, as embed_corpus.py does", () => {
    expect(encodeInt8(new Float32Array([1, -1, 0, 0.5, 2]))).toBe("f4EAQH8=");
    const bytes = [...atob(encodeInt8(new Float32Array([1, -1, 0, 0.5, 2])))].map((char) => {
      const byte = char.charCodeAt(0);
      return byte > 127 ? byte - 256 : byte;
    });
    expect(bytes).toEqual([127, -127, 0, 64, 127]);
  });

  it("decodes to length 1, in the same direction", () => {
    const decoded = decodeInt8(encodeInt8(new Float32Array([0.6, -0.8, 0, 0])), 4)!;
    expect(Math.hypot(...decoded)).toBeCloseTo(1, 6);
    expect(decoded[0]!).toBeGreaterThan(0);
    expect(decoded[1]!).toBeLessThan(0);
    expect(decoded[0]! / -decoded[1]!).toBeCloseTo(0.6 / 0.8, 1);
  });

  it("refuses a vector that does not hold the dimensions asked for", () => {
    expect(decodeInt8(encodeInt8(new Float32Array([1, 0, 0])), 4)).toBeNull();
  });
});

describe("meanNormalised", () => {
  it("is the sum of the passages scaled to length 1", () => {
    const mean = meanNormalised([new Float32Array([1, 0]), new Float32Array([0, 1])]);
    expect(mean[0]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(mean[1]).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it("leaves a zero vector at zero instead of dividing by it", () => {
    expect([...meanNormalised([new Float32Array([0, 0])])]).toEqual([0, 0]);
  });
});

describe("vaultPath", () => {
  it("is Obsidian's normalizePath: slashes, no duplicates or edges, plain spaces, NFC", () => {
    expect(vaultPath("a\\b//c.md")).toBe("a/b/c.md");
    expect(vaultPath("/a/b/")).toBe("a/b");
    expect(vaultPath("a\u00A0b\u202Fc.md")).toBe("a b c.md");
    expect(vaultPath("Cafe\u0301.md")).toBe("Caf\u00e9.md");
    expect(vaultPath("")).toBe("/");
  });

  it("leaves an ordinary vault path alone", () => {
    expect(vaultPath("wayfinder/maps/README.md")).toBe("wayfinder/maps/README.md");
  });
});

const WORKED = "---\nstatus: open\n---\n# Maps resolve tickets\n\nA map resolves a ticket with `resolve()`.\n```ts\nconst x = 1;\n```\n\nDone.\n";

describe("embeddableText and noteDigest", () => {
  it("reproduces the worked example in ticket 026's Answer, text and digest", () => {
    expect(embeddableText({ path: "maps.md", text: WORKED })).toBe("Maps resolve tickets\n\nA map resolves a ticket with .\n\nDone.\n");
    expect(noteDigest("maps.md", WORKED)).toBe("69ae6d32a4b0fdd0");
  });

  it("labels a note with no heading by its frontmatter title as YAML reads it, so text 2 (ticket 053) has another digest from text 1", () => {
    const quoted = "---\ntitle: \"Play: a spinning player's gun\"\nstatus: open\n---\nSpins and shoots.\n\nDone.\n";
    // Golden: the title without its quotes. Text 1 embedded `"Play: ... gun"` with them, digest 2d5029de29b631e7.
    expect(embeddableText({ path: "play.md", text: quoted })).toBe("Play: a spinning player's gun\n\nSpins and shoots.\n\nDone.\n");
    expect(noteDigest("play.md", quoted)).toBe("1d94adc947a596f7");
    expect(noteDigest("play.md", quoted)).toBe(fnvReference("Play: a spinning player's gun\n\nSpins and shoots.\n\nDone.\n"));
    expect(noteDigest("play.md", quoted)).not.toBe("2d5029de29b631e7");
    // The same title written plain, in single quotes, or with escapes in double quotes is one text: Obsidian has one value for them.
    const plain = quoted.replace('"Play: a spinning player\'s gun"', "Play: a spinning player's gun");
    const single = quoted.replace('"Play: a spinning player\'s gun"', "'Play: a spinning player''s gun'");
    expect(noteDigest("play.md", plain)).toBe(noteDigest("play.md", quoted));
    expect(noteDigest("play.md", single)).toBe(noteDigest("play.md", quoted));
  });

  it("keeps the digest through a frontmatter edit, a header line edit, a code edit, a move and CRLF", () => {
    const digest = noteDigest("maps.md", WORKED);
    expect(noteDigest("maps.md", WORKED.replace("status: open", "status: closed"))).toBe(digest);
    expect(noteDigest("maps.md", WORKED.replace("const x = 1;", "const y = 2;"))).toBe(digest);
    expect(noteDigest("elsewhere/deeper/maps.md", WORKED)).toBe(digest);
    expect(noteDigest("maps.md", WORKED.replace(/\n/g, "\r\n"))).toBe(digest);
    expect(noteDigest("maps.md", `\uFEFF${WORKED}`)).toBe(digest);
  });

  it("changes it for an edit to the prose or the label", () => {
    const digest = noteDigest("maps.md", WORKED);
    expect(noteDigest("maps.md", WORKED.replace("Done.", "Finished."))).not.toBe(digest);
    expect(noteDigest("maps.md", WORKED.replace("# Maps resolve tickets", "# Maps close tickets"))).not.toBe(digest);
  });

  it("leaves a ## Comments section out (text 3, ticket semantra/agent-cli 255), up to the next heading of level 1 or 2", () => {
    const ticket =
      "---\ntitle: Stop keeps the work\n---\n## Question\n\nDoes Stop keep it?\n\n## Comments\n\n- **2026-11-15**: R: a ruling.\n\n### Run\n\nA check.\n\n## Answer\n\nYes.\n";
    expect(embeddableText({ path: "t.md", text: ticket })).toBe(
      "Stop keeps the work\n\n## Question\n\nDoes Stop keep it?\n\n## Answer\n\nYes.\n",
    );
    const last = "# Note\n\nProse.\n\n## Comments\n\n- one\n- two";
    expect(embeddableText({ path: "n.md", text: last })).toBe("Note\n\nProse.\n\n");
    // A comment added or edited is no edit to the meaning: the digest stays, so nothing is embedded again.
    expect(noteDigest("t.md", ticket.replace("R: a ruling.", "R: a ruling.\n- **2026-11-16**: another."))).toBe(noteDigest("t.md", ticket));
    // Only a level-2 heading named exactly Comments.
    for (const kept of ["### Comments\n\nkept", "## Comments about tone\n\nkept", "## comments\n\nkept"]) {
      expect(embeddableText({ path: "k.md", text: `# K\n\n${kept}\n` })).toContain("kept");
    }
  });

  it("changes it for a rename only when the note's label is its file name", () => {
    const bare = "Some prose here.\n";
    expect(noteDigest("one.md", bare)).not.toBe(noteDigest("two.md", bare));
    expect(noteDigest("one.md", `# Titled\n\n${bare}`)).toBe(noteDigest("two.md", `# Titled\n\n${bare}`));
  });

  it("gives an NFD file name and a backslash path the digest of the NFC, forward-slash path", () => {
    const bare = "Some prose here.\n";
    const nfc = noteDigest("notes/Caf\u00e9.md", bare);
    expect(noteDigest("notes/Cafe\u0301.md", bare)).toBe(nfc);
    expect(noteDigest("notes\\Caf\u00e9.md", bare)).toBe(nfc);
    expect(noteDigest("notes\\Cafe\u0301.md", bare)).toBe(nfc);
    // Without `vaultPath` all three would differ: the label is the text after the last slash.
    expect(fnv1a64(embeddableText({ path: "notes/Cafe\u0301.md", text: bare }))).toBe(nfc);
    expect(fnv1a64(`Cafe\u0301\n\n${bare}`)).not.toBe(nfc);
  });
});

describe("fileDigest", () => {
  it("is the same for CRLF, CR and a BOM, and differs for any other edit", () => {
    expect(fileDigest("a\r\nb")).toBe(fileDigest("a\nb"));
    expect(fileDigest("a\rb")).toBe(fileDigest("a\nb"));
    expect(fileDigest("\uFEFFa\nb")).toBe(fileDigest("a\nb"));
    expect(fileDigest("a\nc")).not.toBe(fileDigest("a\nb"));
  });

  it("sees an edit to the frontmatter that noteDigest does not", () => {
    expect(fileDigest(WORKED.replace("status: open", "status: closed"))).not.toBe(fileDigest(WORKED));
  });
});

const BUNDLE: VaultBundle = {
  vault: { name: "V", format: "vault", notes: 2 },
  nodes: [
    { path: "a.md", label: "A", kind: "note", group: "" },
    { path: "b.md", label: "B", kind: "note", group: "" },
    { path: "folder", label: "folder", kind: "folder", group: "folder" },
  ],
  links: [],
};
const FILES: VaultFile[] = [
  { path: "a.md", text: "# A\n\nAlpha body.", modified: 1, size: 14 },
  { path: "b.md", text: "# B\n\nBeta body.", modified: 2, size: 13 },
];

describe("embeddableNotes", () => {
  it("makes each note's text and its digest", () => {
    const [note] = embeddableNotes(BUNDLE, FILES);
    expect(note).toEqual({ path: "a.md", text: "A\n\nAlpha body.", digest: fnvReference("A\n\nAlpha body.") });
  });

  it("leaves a Canvas file out: it is a node of the bundle, but its text is JSON", () => {
    const bundle = { ...BUNDLE, nodes: [...BUNDLE.nodes, { path: "board.canvas", label: "board", kind: "canvas", group: "" }] };
    const files = [...FILES, { path: "board.canvas", text: '{"nodes":[],"edges":[]}', modified: 3, size: 22 }];
    expect(embeddableNotes(bundle, files).map((note) => note.path)).toEqual(["a.md", "b.md"]);
  });

  it("leaves a note over the size cap out, and takes one at the cap", () => {
    const bundle = { ...BUNDLE, nodes: [...BUNDLE.nodes, { path: "huge.md", label: "huge", kind: "note", group: "" }, { path: "edge.md", label: "edge", kind: "note", group: "" }] };
    const files = [
      ...FILES,
      { path: "huge.md", text: "# Huge\n\nx", modified: 1, size: MAX_NOTE_BYTES + 1 },
      { path: "edge.md", text: "# Edge\n\nx", modified: 1, size: MAX_NOTE_BYTES },
    ];
    expect(embeddableNotes(bundle, files).map((note) => note.path)).toEqual(["a.md", "b.md", "edge.md"]);
  });

  it("chooses notes by the files passed, not by kind: a note whose Type says folder is still a note", () => {
    const bundle = {
      ...BUNDLE,
      nodes: [
        { path: "a.md", label: "A", kind: "folder", group: "" },
        { path: "b.md", label: "B", kind: "tag", group: "" },
        { path: "folder", label: "folder", kind: "folder", group: "folder" },
      ],
    };
    const extra = { path: "not-in-bundle.md", text: "# X\n", modified: 1, size: 4 };
    expect(embeddableNotes(bundle, [...FILES, extra]).map((note) => note.path)).toEqual(["a.md", "b.md"]);
  });

  it("keeps the path the vault gave, and digests the normalised one", () => {
    const path = "notes\\Cafe\u0301.md";
    const bundle = { ...BUNDLE, nodes: [{ path, label: "x", kind: "note", group: "" }] };
    const [note] = embeddableNotes(bundle, [{ path, text: "Some prose here.\n", modified: 1, size: 17 }]);
    expect(note!.path).toBe(path);
    expect(note!.digest).toBe(noteDigest("notes/Caf\u00e9.md", "Some prose here.\n"));
  });

  it("gives the same digest to the same text whatever the path or the modified time", () => {
    const digest = (path: string, modified: number) =>
      embeddableNotes({ ...BUNDLE, nodes: [{ path, label: "x", kind: "note", group: "" }] }, [{ path, text: "# A\n\nSame.", modified, size: 10 }])[0]!.digest;
    expect(digest("a.md", 1)).toBe(digest("moved/renamed.md", 99));
  });
});
