import { describe, expect, it } from "vitest";

import { GRAPHIFY_OUTPUT, ignores } from "./gitignore";

describe("ignores", () => {
  it("ignores a folder named with a trailing slash, and everything under it, but not a file of that name", () => {
    expect(ignores("dist/", "dist", true)).toBe(true);
    expect(ignores("dist/", "dist/app.js", false)).toBe(true);
    expect(ignores("dist/", "src/dist/app.js", false)).toBe(true);
    expect(ignores("dist/", "dist", false)).toBe(false);
  });

  it("matches a glob against a file name at any depth", () => {
    expect(ignores("*.log", "a.log", false)).toBe(true);
    expect(ignores("*.log", "logs/deep/b.log", false)).toBe(true);
    expect(ignores("*.log", "a.log.md", false)).toBe(false);
  });

  it("anchors a pattern with a leading slash to the root", () => {
    expect(ignores("/build", "build", true)).toBe(true);
    expect(ignores("/build", "build/x.js", false)).toBe(true);
    expect(ignores("/build", "src/build", true)).toBe(false);
  });

  it("reads ** as any number of folders", () => {
    expect(ignores("**/tmp", "tmp", true)).toBe(true);
    expect(ignores("**/tmp", "a/b/tmp", true)).toBe(true);
    expect(ignores("**/tmp", "a/b/tmp/x.txt", false)).toBe(true);
    expect(ignores("a/**/z.txt", "a/z.txt", false)).toBe(true);
    expect(ignores("a/**/z.txt", "a/b/c/z.txt", false)).toBe(true);
    expect(ignores("a/**/z.txt", "b/z.txt", false)).toBe(false);
    expect(ignores("out/**", "out/x/y.txt", false)).toBe(true);
  });

  it("anchors a pattern that holds a slash in the middle", () => {
    expect(ignores("docs/*.pdf", "docs/a.pdf", false)).toBe(true);
    expect(ignores("docs/*.pdf", "docs/deep/a.pdf", false)).toBe(false);
    expect(ignores("docs/*.pdf", "x/docs/a.pdf", false)).toBe(false);
  });

  it("lets a later negation take a file back, and the last matching line win", () => {
    const text = "*.log\n!keep.log\n";
    expect(ignores(text, "a.log", false)).toBe(true);
    expect(ignores(text, "keep.log", false)).toBe(false);
    expect(ignores("!keep.log\n*.log", "keep.log", false)).toBe(true);
  });

  it("cannot take a file back out of an ignored folder", () => {
    expect(ignores("dist/\n!dist/keep.txt", "dist/keep.txt", false)).toBe(true);
  });

  it("skips blank lines and comments, and treats an escaped hash as a name", () => {
    const text = "\n# a comment\n   \n*.tmp\n\\#notes\n";
    expect(ignores(text, "x.tmp", false)).toBe(true);
    expect(ignores(text, "# a comment", false)).toBe(false);
    expect(ignores(text, "#notes", false)).toBe(true);
  });

  it("ignores nothing for an empty file, and copes with CRLF line ends", () => {
    expect(ignores("", "a.png", false)).toBe(false);
    expect(ignores("*.png\r\n", "a.png", false)).toBe(true);
  });

  it("matches a single character with ? and treats other punctuation literally", () => {
    expect(ignores("a?.txt", "ab.txt", false)).toBe(true);
    expect(ignores("a?.txt", "a.txt", false)).toBe(false);
    expect(ignores("a+b.txt", "a+b.txt", false)).toBe(true);
    expect(ignores("a+b.txt", "aab.txt", false)).toBe(false);
  });

  it("never ignores Graphify's output folder, nor what is in it, at any depth: it is what Semantra reads", () => {
    expect(GRAPHIFY_OUTPUT).toBe("graphify-out");
    expect(ignores("graphify-out/\n", "graphify-out", true)).toBe(false);
    expect(ignores("graphify-out/\n", "graphify-out/graph.json", false)).toBe(false);
    expect(ignores("graphify-out\n*.json\n", "graphify-out/cache/a.json", false)).toBe(false);
    expect(ignores("**/graphify-out/\n", "tools/graphify-out/graph.json", false)).toBe(false);
    expect(ignores("graphify-out/\n*.json\n", "graph.json", false)).toBe(true);
    // Only the folder of that exact name.
    expect(ignores("graphify-out-old/\n", "graphify-out-old", true)).toBe(true);
  });
});
