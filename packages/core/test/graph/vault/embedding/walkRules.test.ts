// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { isNoteFile, MAX_DEPTH, MAX_NOTE_BYTES, skipsFolder } from "../../../../src/graph/vault/walkRules";

describe("walk rules", () => {
  it("skips every dotfolder and the folders that never hold notes", () => {
    for (const name of [".obsidian", ".trash", ".git", ".semantra", "node_modules"]) expect(skipsFolder(name)).toBe(true);
    for (const name of ["wayfinder", "Daily notes", "node_modules2"]) expect(skipsFolder(name)).toBe(false);
  });

  it("reads a visible .md or .canvas file and nothing else", () => {
    expect(isNoteFile("map.md")).toBe(true);
    expect(isNoteFile("Board.CANVAS")).toBe(true);
    expect(isNoteFile(".hidden.md")).toBe(false);
    expect(isNoteFile("photo.png")).toBe(false);
    expect(isNoteFile("notes.md.bak")).toBe(false);
  });

  it("keeps the numbers the browser walk had", () => {
    expect(MAX_DEPTH).toBe(40);
    expect(MAX_NOTE_BYTES).toBe(2 * 1024 * 1024);
  });
});
