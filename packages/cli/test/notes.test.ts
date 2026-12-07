import { describe, expect, it } from "vitest";

import { MAX_CANDIDATES, NoteNameError, resolveNote } from "../src/notes";

const PATHS = ["Home.md", "Notes/Plan.md", "Dup/Plan.md", "Projects/Alpha.md", "wayfinder/issues/030 Graph verbs.md", "wayfinder/issues/029 Search.md"];

const failure = (name: string, paths: readonly string[] = PATHS): NoteNameError => {
  try {
    resolveNote(name, paths);
  } catch (error) {
    expect(error).toBeInstanceOf(NoteNameError);
    return error as NoteNameError;
  }
  throw new Error(`"${name}" resolved`);
};

describe("resolveNote", () => {
  it("takes the exact path first", () => {
    expect(resolveNote("Projects/Alpha.md", PATHS)).toBe("Projects/Alpha.md");
    // An exact path wins over a file name that is also another note's.
    expect(resolveNote("Notes/Plan.md", PATHS)).toBe("Notes/Plan.md");
  });

  it("takes the path without .md second", () => {
    expect(resolveNote("Projects/Alpha", PATHS)).toBe("Projects/Alpha.md");
    expect(resolveNote("wayfinder/issues/030 Graph verbs", PATHS)).toBe("wayfinder/issues/030 Graph verbs.md");
  });

  it("takes a unique file name third, without folders or .md, without regard to case", () => {
    expect(resolveNote("Alpha", PATHS)).toBe("Projects/Alpha.md");
    expect(resolveNote("alpha", PATHS)).toBe("Projects/Alpha.md");
    expect(resolveNote("ALPHA.md", PATHS)).toBe("Projects/Alpha.md");
    expect(resolveNote("030 graph VERBS", PATHS)).toBe("wayfinder/issues/030 Graph verbs.md");
    expect(resolveNote("  Home  ", PATHS)).toBe("Home.md");
  });

  it("takes any other node id given exactly when it is handed the ids", () => {
    expect(resolveNote("tag:homestudio", PATHS, new Set(["tag:homestudio", "wayfinder"]))).toBe("tag:homestudio");
    expect(resolveNote("wayfinder", PATHS, new Set(["wayfinder"]))).toBe("wayfinder");
    expect(() => resolveNote("tag:homestudio", PATHS)).toThrow(NoteNameError);
  });

  it("refuses a file name two notes share, and lists both", () => {
    const error = failure("plan");
    expect(error.message).toContain('"plan" names 2 notes');
    expect(error.candidates).toEqual(["Dup/Plan.md", "Notes/Plan.md"]);
  });

  it("lists at most 10 candidates and says there are more", () => {
    const many = Array.from({ length: 14 }, (_, index) => `folder${String(index).padStart(2, "0")}/Same.md`);
    const error = failure("same", many);
    expect(error.candidates).toHaveLength(MAX_CANDIDATES);
    expect(error.message).toContain("names 14 notes");
    expect(error.message).toContain("the first 10 are listed");
  });

  it("refuses an unknown name, and offers the notes whose path holds all of its words", () => {
    const error = failure("graph verbs ticket");
    expect(error.candidates).toEqual([]);
    expect(error.message).toBe('No note is named "graph verbs ticket" in this vault.');
    const near = failure("issues graph");
    expect(near.candidates).toEqual(["wayfinder/issues/030 Graph verbs.md"]);
    expect(near.message).toContain('No note is named "issues graph"');
  });

  it("does not take a folder, a tag or a half of a path for a note", () => {
    expect(() => resolveNote("Projects", PATHS)).toThrow(NoteNameError);
    expect(() => resolveNote("Projects/Alp", PATHS)).toThrow(NoteNameError);
    expect(failure("").candidates).toEqual([]);
  });
});
