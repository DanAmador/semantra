// packages/obsidian-e2e/test/vaultIndex.test.mjs
// What the browser's stand-in for Obsidian says about a note. No browser is started here.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { allTags, linkFinder, readNote } from "../browser/vaultIndex.js";

const NOTE = `---
up: "[[Travel]]"
tags: [travel, index]
related:
  - "[[Choir|the choir]]"
---
# Lisbon

See [[Kyoto#Details]] and [Fado](../Music/Fado%20songs.md), not [the web](https://example.com).
![[Bees]] \`[[Not a link]]\` #sunny/days #1984
`;

describe("the stand-in's index", () => {
  const cache = readNote(NOTE);

  it("finds the links, embeds, properties, heading and tags of a note", () => {
    assert.deepEqual(cache.links.map(({ link }) => link), ["Kyoto#Details", "../Music/Fado songs.md"]);
    assert.deepEqual(cache.embeds.map(({ link }) => link), ["Bees"]);
    assert.deepEqual(cache.frontmatterLinks.map(({ key, link }) => [key, link]), [["up", "Travel"], ["related.0", "Choir"]]);
    assert.deepEqual(cache.headings, [{ level: 1, heading: "Lisbon" }]);
    assert.deepEqual(allTags(cache), ["#travel", "#index", "#sunny/days"]);
  });

  it("says where each link stands in the note's text", () => {
    for (const { original, position } of [...cache.links, ...cache.embeds]) assert.equal(NOTE.slice(position.start.offset, position.end.offset), original);
  });

  it("finds the note a link names, and none for a note that is not there", () => {
    const find = linkFinder(["Travel/Lisbon.md", "Music/Fado songs.md", "Old/Lisbon.md", "Lisbon guide.md"]);
    assert.equal(find("../Music/Fado songs.md", "Travel/Lisbon.md"), "Music/Fado songs.md");
    assert.equal(find("fado songs", "Travel/Lisbon.md"), "Music/Fado songs.md");
    assert.equal(find("Old/Lisbon", "Travel/Lisbon.md"), "Old/Lisbon.md");
    assert.equal(find("", "Travel/Lisbon.md"), "Travel/Lisbon.md");
    assert.equal(find("Kyoto", "Travel/Lisbon.md"), null);
  });
});
