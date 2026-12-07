import { TrustGraphCollectionIdSchema } from "@semantra/core/api";
import { describe, expect, it } from "vitest";

import { collectionIdFromName, documentKindOf, TRUSTGRAPH_COPY } from "./trustgraphCopy";

describe("collectionIdFromName", () => {
  it.each([
    ["Field notes", "field-notes"],
    ["  Field   notes  ", "field-notes"],
    ["Q3 / Board papers!", "q3-board-papers"],
    ["--already-dashed--", "already-dashed"],
    ["Café Noir", "cafe-noir"],
    ["2026", "2026"],
  ])("makes %j into %j", (name, id) => {
    expect(collectionIdFromName(name)).toBe(id);
  });

  it("keeps at most 63 characters", () => {
    const id = collectionIdFromName("a".repeat(80));
    expect(id).toBe("a".repeat(63));
  });

  it.each(["", "   ", "!!!", "— · —"])("makes %j into no id at all", (name) => {
    expect(collectionIdFromName(name)).toBe("");
  });

  it("makes ids the server takes as a collection id", () => {
    for (const name of ["Field notes", "Q3 / Board papers!", "Café Noir", "x".repeat(90)]) {
      expect(TrustGraphCollectionIdSchema.safeParse(collectionIdFromName(name)).success).toBe(true);
    }
  });
});

describe("documentKindOf", () => {
  it.each([
    ["report.pdf", "application/pdf"],
    ["REPORT.PDF", "application/pdf"],
    ["notes.txt", "text/plain"],
    ["readme.md", "text/markdown"],
    ["chapter.one.markdown", "text/markdown"],
  ])("reads %s as %s", (name, kind) => {
    expect(documentKindOf({ name })).toBe(kind);
  });

  // A name with no extension is not read by its name ("pdf"), nor is an extension that names no kind ("x.constructor").
  it.each(["slides.pptx", "photo.png", "notes", "archive.tar.gz", "pdf", "md", "x.constructor", "x.toString"])("reads %s as nothing", (name) => {
    expect(documentKindOf({ name })).toBeUndefined();
  });
});

describe("TRUSTGRAPH_COPY", () => {
  it("has no em dash in anything it says", () => {
    for (const line of Object.values(TRUSTGRAPH_COPY)) expect(line).not.toContain("—");
  });
});
