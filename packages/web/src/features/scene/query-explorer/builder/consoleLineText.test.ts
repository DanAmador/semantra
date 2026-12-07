import { describe, expect, it } from "vitest";

import { consoleLineText } from "./consoleLineText";

import { byId, byKind, filter } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";

// Moved from the bottom bar's `consoleLines.test.ts` when the bar went (ticket 073): a Group's
// `queries` key still names its Groups by a line's text.

const lens = (id: string, query: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  label: `Lens ${id}`,
  origin: "user",
  action: "highlight",
  producer: { kind: "pipeline", source: byKind("code"), effectors: [] },
  ...query,
});

describe("a line's text", () => {
  it("prints a line with no action as its condition alone", () => {
    const { action: _action, ...bare } = lens("a");
    expect(consoleLineText(bare)).toBe("kind:code");
    expect(consoleLineText({ ...bare, producer: { kind: "pipeline", source: byKind("code"), effectors: [filter("label", "~", "main")] } })).not.toMatch(
      /^highlight/
    );
  });

  it("prints the query in the command grammar", () => {
    const grouping: NamedQuery = {
      id: "grouping:1",
      handle: "grouping1",
      label: "group by folder",
      origin: "user",
      producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true },
    };
    expect(consoleLineText(grouping)).toBe("group by folder");
    expect(consoleLineText(lens("a"))).toBe("highlight kind:code");
    expect(consoleLineText(lens("h", { action: "hide", producer: { kind: "pipeline", source: byId(["x", "y"]), effectors: [] } }))).toBe(
      "hide entity:x or entity:y"
    );
  });
});
