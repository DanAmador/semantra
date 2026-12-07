import { describe, expect, it } from "vitest";

import { WORKSPACE_COPY } from "@/shared/copy/workspaceCopy";

/**
 * Ticket quiet-scene/135: a reload does not restore the browser's Workspace (the build keeps no copy
 * of it; the static demo only offers "Continue where you left off"), so its state says only what is
 * true.
 */
describe("WORKSPACE_COPY.notSaved", () => {
  it("does not promise the Workspace is kept in this browser", () => {
    expect(WORKSPACE_COPY.notSaved).toBe("Not saved");
    expect(WORKSPACE_COPY.notSaved).not.toMatch(/kept|browser/i);
  });
});

/** Collects every string in the copy, however deep. */
const strings = (value: unknown): string[] =>
  typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

/** Ticket ui-audit/221: the overview's words match what is on screen. */
describe("WORKSPACE_COPY words (#221)", () => {
  it("never says drawer: the Datasets list is a Panel", () => {
    expect(strings(WORKSPACE_COPY).filter((s) => /drawer/i.test(s))).toEqual([]);
    expect(WORKSPACE_COPY.card.hiddenTitle).toMatch(/Datasets Panel/);
  });

  it("has no em dashes", () => {
    expect(strings(WORKSPACE_COPY).filter((s) => s.includes("—"))).toEqual([]);
  });

  it("the empty page does not speak of a Workspace it cannot show", () => {
    expect(WORKSPACE_COPY.empty.body).not.toMatch(/Workspace/);
  });

  it("the kept note names only what Pro adds, not keeping copies of files", () => {
    expect(WORKSPACE_COPY.kept.body).not.toMatch(/copies of your files/);
  });
});
