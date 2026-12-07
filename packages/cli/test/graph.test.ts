import { afterEach, describe, expect, it } from "vitest";

import { RELATIONS } from "../src/args";
import { neighboursOf, notesTagged, tagName } from "../src/graph";
import { notePaths } from "../src/notes";
import { readSnapshot } from "../src/vault";

import { cleanUp, fixtureVault } from "./helpers";

afterEach(cleanUp);

const bundleOf = async () => (await readSnapshot(await fixtureVault("graph"))).bundle;

const TICKET = "wayfinder/issues/010 Alpha ticket.md";
const BETA_TICKET = "wayfinder/issues/011 Beta ticket.md";

describe("neighboursOf, over the graph fixture", () => {
  it("lists a note's neighbours in and out, out first, then by relation, then by path", async () => {
    const bundle = await bundleOf();
    expect(neighboursOf(bundle, "Projects/Alpha.md", { relations: [], direction: "both" })).toEqual([
      { path: "Home.md", label: "Home", kind: "note", relation: "links_to", direction: "out" },
      { path: "tag:homestudio/text-cuts", label: "homestudio/text-cuts", kind: "tag", relation: "tagged", direction: "out" },
      { path: "Projects", label: "Projects", kind: "folder", relation: "contains", direction: "in" },
      { path: "Home.md", label: "Home", kind: "note", relation: "links_to", direction: "in" },
      { path: TICKET, label: "Alpha ticket", kind: "note", relation: "links_to", direction: "in" },
    ]);
  });

  it("reads a ticket's frontmatter blocked_by wikilinks and tags", async () => {
    const bundle = await bundleOf();
    const links = neighboursOf(bundle, TICKET, { relations: ["blocked_by", "tagged"], direction: "both" });
    expect(links).toEqual([
      { path: BETA_TICKET, label: "Beta ticket", kind: "note", relation: "blocked_by", direction: "out" },
      { path: "tag:status/open", label: "status/open", kind: "tag", relation: "tagged", direction: "out" },
      { path: "tag:wayfinder/ticket", label: "wayfinder/ticket", kind: "tag", relation: "tagged", direction: "out" },
    ]);
    // The same edge from the other end: the blocker sees what it blocks.
    expect(neighboursOf(bundle, BETA_TICKET, { relations: ["blocked_by"], direction: "both" })).toEqual([
      { path: TICKET, label: "Alpha ticket", kind: "note", relation: "blocked_by", direction: "in" },
    ]);
  });

  it("reads an embed, and keeps the embedded note's folder out of the way of the link", async () => {
    const bundle = await bundleOf();
    expect(neighboursOf(bundle, "Home.md", { relations: ["embeds"], direction: "both" })).toEqual([
      { path: "Notes/Plan.md", label: "Plan", kind: "note", relation: "embeds", direction: "out" },
    ]);
    expect(neighboursOf(bundle, "Notes/Plan.md", { relations: ["embeds"], direction: "both" })).toEqual([
      { path: "Home.md", label: "Home", kind: "note", relation: "embeds", direction: "in" },
    ]);
  });

  it("takes only the direction asked for", async () => {
    const bundle = await bundleOf();
    const out = neighboursOf(bundle, "Projects/Alpha.md", { relations: ["links_to"], direction: "out" });
    expect(out.map((link) => [link.path, link.direction])).toEqual([["Home.md", "out"]]);
    const into = neighboursOf(bundle, "Projects/Alpha.md", { relations: ["links_to"], direction: "in" });
    expect(into.map((link) => [link.path, link.direction])).toEqual([
      ["Home.md", "in"],
      [TICKET, "in"],
    ]);
  });

  it("lists a neighbour once for each relation that joins them", async () => {
    const bundle = await bundleOf();
    const withTicket = neighboursOf(bundle, TICKET, { relations: [], direction: "out" }).filter((link) => link.path === BETA_TICKET);
    expect(withTicket.map((link) => link.relation)).toEqual(["blocked_by"]);
  });

  it("answers for a tag by its id, and for a note with nothing linked", async () => {
    const bundle = await bundleOf();
    const tagged = neighboursOf(bundle, "tag:homestudio", { relations: [], direction: "both" });
    expect(tagged.map((link) => [link.relation, link.direction, link.path])).toEqual([
      ["contains", "out", "tag:homestudio/audio"],
      ["contains", "out", "tag:homestudio/text-cuts"],
      ["tagged", "in", "Home.md"],
    ]);
    expect(neighboursOf(bundle, "Dup/Plan.md", { relations: ["tagged", "blocked_by"], direction: "both" })).toEqual([]);
  });

  it("names every relation the bundle can hold", () => {
    expect(RELATIONS).toEqual(["contains", "links_to", "links_to_block", "embeds", "refers_to", "blocked_by", "up", "related", "property", "tagged", "on_canvas", "canvas_edge", "bookmarked"]);
  });
});

describe("notesTagged, over the graph fixture", () => {
  it("takes the notes under a tag and under every tag nested in it, each with the tags that matched", async () => {
    const bundle = await bundleOf();
    expect(notesTagged(bundle, "homestudio", { exact: false })).toEqual({
      tag: "homestudio",
      notes: [
        { path: "Home.md", label: "Home", tags: ["homestudio"] },
        { path: "Projects/Alpha.md", label: "Alpha", tags: ["homestudio/text-cuts"] },
        { path: "Projects/Beta.md", label: "Beta", tags: ["homestudio/audio", "homestudio/text-cuts"] },
      ],
      nested: ["homestudio/audio", "homestudio/text-cuts"],
    });
  });

  it("drops the nested tags with exact", async () => {
    const bundle = await bundleOf();
    expect(notesTagged(bundle, "homestudio", { exact: true })).toEqual({
      tag: "homestudio",
      notes: [{ path: "Home.md", label: "Home", tags: ["homestudio"] }],
      nested: [],
    });
  });

  it("takes a nested tag on its own", async () => {
    const bundle = await bundleOf();
    const result = notesTagged(bundle, "homestudio/text-cuts", { exact: false });
    expect(result.notes.map((note) => note.path)).toEqual(["Projects/Alpha.md", "Projects/Beta.md"]);
    expect(result.nested).toEqual([]);
  });

  it("takes a parent tag no note carries by itself, which exists only for its children", async () => {
    const bundle = await bundleOf();
    const result = notesTagged(bundle, "status", { exact: false });
    expect(result.notes).toEqual([
      { path: TICKET, label: "Alpha ticket", tags: ["status/open"] },
      { path: BETA_TICKET, label: "Beta ticket", tags: ["status/resolved"] },
    ]);
    expect(result.nested).toEqual(["status/open", "status/resolved"]);
    expect(notesTagged(bundle, "status", { exact: true }).notes).toEqual([]);
  });

  it("reads #x, x and tag:x as one tag, without regard to case", async () => {
    const bundle = await bundleOf();
    const plain = notesTagged(bundle, "homestudio", { exact: false });
    for (const form of ["#homestudio", "tag:homestudio", "  HomeStudio ", "homestudio/"]) {
      const result = notesTagged(bundle, form, { exact: false });
      expect(result.notes).toEqual(plain.notes);
      expect(result.nested).toEqual(plain.nested);
    }
    expect(tagName("#a/b")).toBe("a/b");
    expect(tagName("tag:a/b")).toBe("a/b");
    expect(tagName("a/b")).toBe("a/b");
  });

  it("answers a tag no note carries with no notes", async () => {
    const bundle = await bundleOf();
    expect(notesTagged(bundle, "nothing/here", { exact: false })).toEqual({ tag: "nothing/here", notes: [], nested: [] });
  });

  it("names the notes of the bundle for `notePaths`, and no folder or tag", async () => {
    const bundle = await bundleOf();
    expect(notePaths(bundle).sort()).toEqual(["Dup/Plan.md", "Home.md", "Notes/Plan.md", "Projects/Alpha.md", "Projects/Beta.md", BETA_TICKET, TICKET].sort());
  });
});
