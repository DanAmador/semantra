import { describe, expect, it } from "vitest";

import { isConsoleLine } from "./consoleLine";
import { byKind } from "./derivedQuery";
import { liveGroupingQuery } from "./liveGrouping";
import type { NamedQuery } from "./namedQuery";

// Moved from the bottom bar's `consoleLines.test.ts` when the bar went (ticket 073): the Workspace
// overview's Queries figure and a Group's `queries` key still read which queries are a person's lines.

const grouping = (id: string): NamedQuery => ({
  id,
  handle: id.replace(/[^a-z0-9]/gi, ""),
  label: "group by folder",
  origin: "user",
  producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true },
});

const lens = (id: string, query: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  label: `Lens ${id}`,
  origin: "user",
  action: "highlight",
  producer: { kind: "pipeline", source: byKind("code"), effectors: [] },
  ...query,
});

describe("which queries are a person's lines", () => {
  it("shows user queries and user hides, never machinery", () => {
    expect(isConsoleLine(lens("a"))).toBe(true);
    expect(isConsoleLine(grouping("grouping:1"))).toBe(true);
    expect(isConsoleLine(lens("hide:1", { role: "selection", action: "hide" }))).toBe(true);
    // The current selection is user-origin but a selection layer, not a line.
    expect(isConsoleLine(lens("selection:current", { role: "selection", action: "select" }))).toBe(false);
    expect(isConsoleLine(lens("kind-hide:code", { origin: "system", action: "hide" }))).toBe(false);
    expect(isConsoleLine(lens("territories:scene", { origin: "system", action: undefined }))).toBe(false);
    expect(isConsoleLine(lens("system:hover", { origin: "system", transient: true }))).toBe(false);
  });

  it("is false for the live Group by, and true for a frozen copy of it", () => {
    const live = liveGroupingQuery({ keys: [{ kind: "folder" }] }, new Set());
    expect(isConsoleLine(live)).toBe(false);
    expect(isConsoleLine(grouping("grouping:copy"))).toBe(true);
  });
});
