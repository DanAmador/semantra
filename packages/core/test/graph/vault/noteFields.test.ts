// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { isBlockerKey, parseNote, unquoteScalar } from "../../../src/graph/vault/noteFields";

describe("parseNote", () => {
  it("reads a wayfinder ticket's header lines, label and kind", () => {
    const parsed = parseNote(
      "wayfinder/garden/issues/591-a-bed-s-watering.md",
      [
        "# A bot's skill is one number from 0 to 1",
        "",
        "Status: resolved",
        "Type: task",
        "Blocked by: 610, 611",
        "",
        "## Question",
        "",
        "Replace the three fixed bot profiles.",
      ].join("\n"),
    );
    expect(parsed.label).toBe("A bot's skill is one number from 0 to 1");
    expect(parsed.kind).toBe("task");
    expect(parsed.fields).toEqual({ status: "resolved", type: "task", blocked_by: "610, 611" });
    expect(parsed.body).toContain("Replace the three fixed bot profiles.");
    expect(parsed.body).not.toContain("Status: resolved");
  });

  it("reads frontmatter, and labels a note with no heading by its title", () => {
    const parsed = parseNote("note.md", "---\ntitle: Real Title\ntype: research\n---\n\nBody text.\n");
    expect(parsed.label).toBe("Real Title");
    expect(parsed.kind).toBe("research");
    expect(parsed.fields).toEqual({ title: "Real Title", type: "research" });
  });

  it("labels a note by its first heading over its frontmatter title, the spec's order", () => {
    const parsed = parseNote("folder/name.md", "---\ntitle: Front Title\n---\n\n# The Heading\n\nBody.\n");
    expect(parsed.label).toBe("The Heading");
    expect(parsed.fields.title).toBe("Front Title");
  });

  it("does not take three backticks with a backtick later on the line as a fence", () => {
    const parsed = parseNote("note.md", "# T\n\n```const x```is inline\n\nSee [[Two]].\n");
    expect(parsed.body).toContain("[[Two]]");
    expect(parsed.body).toContain("is inline");
  });

  it("still takes three backticks with an info string and no backtick after as a fence", () => {
    const parsed = parseNote("note.md", "# T\n\n```ts title\n[[hidden]]\n```\n\nSee [[Two]].\n");
    expect(parsed.body).not.toContain("hidden");
    expect(parsed.body).toContain("[[Two]]");
  });

  it("falls back to the basename, and to kind note", () => {
    const parsed = parseNote("folder/Some Note.md", "Just a body.\n");
    expect(parsed.label).toBe("Some Note");
    expect(parsed.kind).toBe("note");
  });

  it("does not mistake a --- rule in the body for frontmatter", () => {
    const parsed = parseNote("note.md", "# Title\n\nAbove.\n\n---\n\nBelow.\n");
    expect(parsed.fields).toEqual({});
    expect(parsed.body).toContain("Above.");
    expect(parsed.body).toContain("Below.");
  });

  it("strips fenced and inline code from the body", () => {
    const parsed = parseNote("note.md", "# T\n\n```\n[[not a link]]\n```\n\nand `[[nor this]]` here.\n");
    expect(parsed.body).not.toContain("not a link");
    expect(parsed.body).not.toContain("nor this");
  });

  it("reads a CRLF ticket the same as an LF one", () => {
    const parsed = parseNote(
      "wayfinder/591-bot.md",
      [
        "# A bot's skill",
        "",
        "Status: resolved",
        "Type: task",
        "Blocked by: 610, 611",
        "",
        "## Question",
        "",
        "Replace the profiles.",
      ].join("\r\n"),
    );
    expect(parsed.fields).toEqual({ status: "resolved", type: "task", blocked_by: "610, 611" });
    expect(parsed.kind).toBe("task");
    expect(parsed.body).not.toContain("Status:");
    expect(parsed.body).toContain("Replace the profiles.");
  });

  it("joins a frontmatter blocked_by block list into the field, as the Obsidian producer joins any list", () => {
    const parsed = parseNote(
      "issues/030 Graph verbs.md",
      [
        "---",
        "status: open",
        "blocked_by:",
        '  - "[[issues/029 Search|029]]"',
        "  - '[[issues/028 Tags|028]]'",
        "tags:",
        "  - project/semantra",
        "---",
        "# Graph verbs",
      ].join("\n"),
    );
    expect(parsed.fields).toEqual({ status: "open", blocked_by: "[[issues/029 Search|029]], [[issues/028 Tags|028]]" });
    expect(parsed.tags).toEqual(["project/semantra"]);
  });

  it("reads a blocked_by list whose key line ends in a YAML comment, and a blocked_by with no items as nothing", () => {
    const listed = parseNote("a.md", ["---", "blocked_by:   # omitted when nothing blocks it", "  - 12", "---", "# A"].join("\n"));
    expect(listed.fields.blocked_by).toBe("12");
    const empty = parseNote("b.md", ["---", "status: open", "blocked_by:", "tags:", "  - x", "---", "# B"].join("\n"));
    expect(empty.fields).toEqual({ status: "open" });
  });

  it("lets a Blocked by header line win over the frontmatter list, as it wins over any frontmatter key", () => {
    const parsed = parseNote("a.md", ["---", "blocked_by:", "  - 1", "---", "# A", "Blocked by: 2"].join("\n"));
    expect(parsed.fields.blocked_by).toBe("2");
  });

  it("takes the label from a heading outside code, never from a fenced comment", () => {
    const parsed = parseNote("folder/Install Notes.md", "Intro text.\n\n```bash\n# install deps\nnpm install\n```\n");
    expect(parsed.label).toBe("Install Notes");
    expect(parsed.body).not.toContain("install deps");
  });

  it("gives kind note when the type has no letters or digits", () => {
    const parsed = parseNote("note.md", "# Title\n\nType: ???\n");
    expect(parsed.kind).toBe("note");
  });

  it("treats a blank title as absent and falls back to the heading, then the basename", () => {
    const withHeading = parseNote("folder/x.md", "# Real Heading\n\nTitle:   \n\nBody.\n");
    expect(withHeading.label).toBe("Real Heading");
    expect(withHeading.fields.title).toBeUndefined();

    const bare = parseNote("folder/Some Note.md", "Title:   \n\nBody.\n");
    expect(bare.label).toBe("Some Note");
  });

  it("hides a link inside an indented fence", () => {
    const parsed = parseNote("note.md", "- item\n\n  ```\n  [[hidden]]\n  ```\n\nSee [[shown]].\n");
    expect(parsed.body).not.toContain("hidden");
    expect(parsed.body).not.toContain("```");
    expect(parsed.body).toContain("[[shown]]");
  });

  it("hides a link inside a tilde fence, which only a tilde closes", () => {
    const parsed = parseNote("note.md", "~~~\n[[hidden]]\n```\n[[still hidden]]\n~~~\n\nSee [[shown]].\n");
    expect(parsed.body).not.toContain("hidden");
    expect(parsed.body).toContain("[[shown]]");
  });

  it("does not read a four-dash rule as frontmatter", () => {
    const parsed = parseNote("folder/Dash Note.md", "----\ntitle: Not Front\n----\n\nBody.\n");
    expect(parsed.fields).toEqual({});
    expect(parsed.label).toBe("Dash Note");
    expect(parsed.body).toContain("title: Not Front");
  });

  it("reads frontmatter from a file that starts with a byte-order mark", () => {
    const parsed = parseNote("note.md", "﻿---\ntitle: Bommed\ntype: research\n---\n\nBody.\n");
    expect(parsed.label).toBe("Bommed");
    expect(parsed.kind).toBe("research");
  });

  it("keeps prose between two rules in the body when the block holds no key-value line", () => {
    const parsed = parseNote("note.md", "---\n\nIntro\n\n---\n\nBody [[x]]\n");
    expect(parsed.fields).toEqual({});
    expect(parsed.body).toContain("Intro");
  });

  it("keeps header lines apart in headerFields, so the frontmatter's keys stay out of it", () => {
    const parsed = parseNote("note.md", "---\ntitle: Front\nstatus: open\n---\nStatus: resolved\n\nBody.\n");
    expect(parsed.fields).toEqual({ title: "Front", status: "resolved" });
    expect(parsed.headerFields).toEqual({ status: "resolved" });
    expect(parsed.headerFields).not.toHaveProperty("title");
  });

  it("reads frontmatter tags as a block list, a flow list or one string, without quotes or '#'", () => {
    const tagsOf = (front: string) => parseNote("n.md", `---\n${front}\n---\n# N`).tags;
    expect(tagsOf("title: T\ntags:\n  - wiki/topic\n  - \"#project/homestudio\"\n- 'loose'\nstatus: open")).toEqual([
      "wiki/topic",
      "project/homestudio",
      "loose",
    ]);
    expect(tagsOf("tags: [\"#a\", b/c, ]")).toEqual(["a", "b/c"]);
    expect(tagsOf("tags: a, #b c")).toEqual(["a", "b", "c"]);
    expect(tagsOf("Tags: a")).toEqual(["a"]);
    expect(tagsOf("tags:\nstatus: open")).toEqual([]);
    expect(tagsOf("title: T")).toEqual([]);
    expect(parseNote("n.md", "# N\n\ntags: a\n\n#inline").tags).toEqual([]);
  });

  it("omits heading when the note has no heading outside code", () => {
    const parsed = parseNote("folder/Plain.md", "Status: open\n\n```\n# not a heading\n```\n\nBody.\n");
    expect(parsed).not.toHaveProperty("heading");
    expect(parsed.label).toBe("Plain");
  });

  it("labels a note with no heading by its frontmatter title with the YAML quotes gone (ticket 053)", () => {
    const parsed = parseNote("note.md", '---\ntitle: "Play: a spinning player\'s gun"\nsubtitle: \'It\'\'s here\'\n---\n\nBody.\n');
    expect(parsed.label).toBe("Play: a spinning player's gun");
    expect(parsed.fields).toEqual({ title: "Play: a spinning player's gun", subtitle: "It's here" });
  });

  it("leaves a header line's quotes as written, and a note with a heading to its heading", () => {
    expect(parseNote("h.md", 'Title: "Quoted"\n\nBody.\n').label).toBe('"Quoted"');
    expect(parseNote("h.md", '---\ntitle: "Front"\n---\n# Heading\nTitle: "Quoted"\n').fields.title).toBe('"Quoted"');
    expect(parseNote("h.md", '---\ntitle: "Front"\n---\n# Heading\n').label).toBe("Heading");
  });

  it("reads a quoted number or a quoted blocker as the value, so a quoted blocked_by names its tickets", () => {
    const parsed = parseNote("a.md", '---\nrank: "2"\nblocked_by: "610, 611"\n---\n# A');
    expect(parsed.fields).toEqual({ rank: "2", blocked_by: "610, 611" });
  });

  it("labels a note by its frontmatter title without a trailing YAML comment (ticket 053)", () => {
    const parsed = parseNote("n.md", "---\ntitle: My note # draft\nlang: C#\n---\n\nBody.\n");
    expect(parsed.label).toBe("My note");
    expect(parsed.fields).toEqual({ title: "My note", lang: "C#" });
  });

  it("makes no field of a template line that holds only a comment, and still reads the blocker list under it", () => {
    expect(parseNote("t.md", "---\ntitle: T\nblocked_by:   # omitted when there are none\nstatus: # set later\n---\nBody.").fields).toEqual({ title: "T" });
    const listed = parseNote("t.md", '---\nblocked_by: # tickets\n  - [[a]] # first\n  - "[[b]]"\n---\nBody.');
    expect(listed.fields.blocked_by).toBe("[[a]], [[b]]");
  });

  it("drops an empty quoted value as Obsidian's frontmatter does, so the label falls to the file name", () => {
    const parsed = parseNote("folder/Named.md", '---\ntitle: ""\nsubtitle: \'\'\n---\n\nBody.\n');
    expect(parsed.fields).toEqual({});
    expect(parsed.label).toBe("Named");
  });
});

describe("unquoteScalar", () => {
  it("unescapes \\\", \\\\, \\n and \\t in a double-quoted scalar", () => {
    expect(unquoteScalar('"say \\"hi\\" \\\\ a\\nb\\tc"')).toBe('say "hi" \\ a\nb\tc');
  });

  it("leaves any other escape as written, since only these four are read", () => {
    expect(unquoteScalar('"caf\\u00e9 \\/"')).toBe("caf\\u00e9 \\/");
  });

  it("reads '' as ' in a single-quoted scalar, where a backslash is a backslash", () => {
    expect(unquoteScalar("'it''s a \\n'")).toBe("it's a \\n");
  });

  it("drops a YAML comment after the closing quote", () => {
    expect(unquoteScalar('"x" # why')).toBe("x");
    expect(unquoteScalar("'x'   # why")).toBe("x");
  });

  it("leaves a value that is not one complete quoted scalar as written", () => {
    for (const value of ['"a" and "b"', "'a' and 'b'", '"unclosed', "'unclosed", '"ends with a backslash\\', '"x"y', "plain", "a \"quoted\" word", "[[link]]", "'a'b'"]) {
      expect(unquoteScalar(value)).toBe(value);
    }
  });

  it("reads two quotes as the empty string", () => {
    expect(unquoteScalar('""')).toBe("");
    expect(unquoteScalar("''")).toBe("");
  });

  it("drops a YAML comment after an unquoted value, where the # follows whitespace (ticket 053)", () => {
    expect(unquoteScalar("My note # draft")).toBe("My note");
    expect(unquoteScalar("My note\t#draft")).toBe("My note");
    expect(unquoteScalar("[[a|b]] #  later")).toBe("[[a|b]]");
  });

  it("reads a value that is only a comment as the empty string", () => {
    expect(unquoteScalar("# omitted when there is none")).toBe("");
    expect(unquoteScalar("   #x")).toBe("");
  });

  it("keeps a # that no whitespace precedes, as YAML does, and a # inside a quoted value", () => {
    for (const value of ["C#", "a#b", "issue#12 closed", "https://x.test/a#top"]) expect(unquoteScalar(value)).toBe(value);
    expect(unquoteScalar('"a # b"')).toBe("a # b");
    expect(unquoteScalar("'a # b' # c")).toBe("a # b");
  });
});

describe("parseNote's frontmatter links", () => {
  const link = (key: string, target: string, subpath?: string) => ({
    key,
    ref: { kind: "wiki", target, ...(subpath ? { subpath } : {}), offset: -1 },
  });

  it("lists a wikilink in a property, in a list item and in a flow list, whatever the property is called", () => {
    const parsed = parseNote(
      "t.md",
      [
        "---",
        'map: "[[wayfinder/map|Map: Obsidian plugin release]]"',
        "related:",
        '  - "[[a#Heading|an alias]]"',
        "  - '[[b]]'",
        'see_also: ["[[c]]", "[[d#^blk]]"]',
        "note: plain words, no link",
        "---",
        "# T",
      ].join("\n"),
    );
    expect(parsed.frontmatterLinks).toEqual([
      link("map", "wayfinder/map"),
      link("related", "a", "#Heading"),
      link("related", "b"),
      link("see_also", "c"),
      link("see_also", "d", "#^blk"),
    ]);
  });

  it("lists the blocker list's links under its key, for each reader to leave out", () => {
    const parsed = parseNote("t.md", ["---", "blocked_by:", '  - "[[issues/029 Search|029]]"', "map: \"[[m]]\"", "---", "# T"].join("\n"));
    expect(parsed.frontmatterLinks.map(({ key }) => key)).toEqual(["blocked_by", "map"]);
    expect(isBlockerKey("blocked_by")).toBe(true);
    expect(isBlockerKey("blocked_by.0")).toBe(true);
    expect(isBlockerKey("Blocked by")).toBe(true);
    expect(isBlockerKey("blocked_by_other")).toBe(false);
    expect(isBlockerKey("map")).toBe(false);
  });

  it("reads a list at the key's own indent, and ignores a YAML comment line and a body wikilink", () => {
    const parsed = parseNote("t.md", ["---", "related:", '- "[[a]]"', "# see [[not-a-link]]", "---", "# T", "", "See [[body]]."].join("\n"));
    expect(parsed.frontmatterLinks).toEqual([link("related", "a")]);
  });

  it("is empty for a note with no frontmatter", () => {
    expect(parseNote("t.md", "# T\n\nSee [[a]].").frontmatterLinks).toEqual([]);
  });
});

describe("parseNote headerLinks (ticket 055)", () => {
  it("lists a header line's links under its key, a title's under none, and leaves the body's and inline code out", () => {
    const parsed = parseNote("t.md", "# See [[t0]]\nParent: [[a|alias]]\nBlocked by: [[b]]\nNote: `[[c]]`\n\nBody [[d]].");
    expect(parsed.headerLinks.map(({ key, ref }) => [key, ref.target])).toEqual([
      ["", "t0"],
      ["Parent", "a"],
      ["Blocked by", "b"],
    ]);
    expect(parsed.headerLinks.every(({ ref }) => ref.offset! >= -1 && ref.offset! < 0)).toBe(true);
  });
});
