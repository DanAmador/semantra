import { describe, expect, it } from "vitest";

import { describeStatement, plainDiagnostic } from "./plainWords";
import type { QueryTextStatement } from "./queryTextTypes";

import { all, byId, byKind, byQueryResult, derive, filter } from "@/entities/query/model/derivedQuery";

const statement = (overrides: Partial<QueryTextStatement>): QueryTextStatement => ({
  sourceText: "",
  sourceLabel: "",
  effectors: [],
  diagnostics: [],
  commands: [],
  chips: [],
  disabled: false,
  ...overrides,
});

// Review M1: a parser row's footer line used to read "Traversal command" (engine jargon) and
// a disabled row "Preview only" (the one row #80 does NOT preview). They now say what runs.
describe("describeStatement", () => {
  it.each([
    [{ action: "highlight" as const, source: all(), sourceLabel: "all" }, "Highlight every node"],
    [{ action: "hide" as const, source: byKind("human"), sourceLabel: "kind:human" }, "Hide every human"],
    [
      {
        action: "highlight" as const,
        source: derive(all(), [filter("type", "=", "code")]),
        sourceLabel: "all[type = code]",
      },
      "Highlight every node where type is code",
    ],
    [
      {
        action: "dim" as const,
        source: derive(byKind("Person"), [filter("year", ">", "2020"), filter("role", "~", "found")]),
        sourceLabel: "kind:Person[year>2020]",
      },
      "Dim every Person where year is more than 2020 and role contains found",
    ],
    [{ action: "label" as const, source: byId(["n1"]), sourceLabel: "entity:Ada Lovelace" }, "Label Ada Lovelace"],
    [{ action: "highlight" as const, source: byId(["n1", "n2"]), sourceLabel: "selected" }, "Highlight the selection"],
    [
      { action: "highlight" as const, source: byQueryResult("named:q1"), sourceLabel: "@q1" },
      "Highlight the results of @q1",
    ],
  ])("%j", (parts, expected) => {
    expect(describeStatement(statement(parts))).toBe(expected);
  });

  it("says how far a neighbor step reaches", () => {
    expect(
      describeStatement(
        statement({
          action: "highlight",
          source: byKind("human"),
          sourceLabel: "kind:human",
          effectors: [{ kind: "neighbors", depth: 1, direction: "both" }],
        })
      )
    ).toBe("Highlight every human and their neighbors");
  });

  it("never uses an em dash", () => {
    expect(
      describeStatement(statement({ action: "highlight", source: all(), sourceLabel: "all" }))
    ).not.toContain("—");
  });
});

// Review M2: the parser's own messages were printed verbatim under the input.
describe("plainDiagnostic", () => {
  it.each([
    ["No source could be resolved.", "Nothing in the scene matches that."],
    ['Invalid predicate "year".', 'Add a comparison to "year", like [year = value].'],
    ['Predicate missing attribute in "= 3".', "A filter needs a property name, like [type = code]."],
    ["No project matched. Type a project name or id.", "No data source by that name."],
    ['Unknown edge type "authored".', 'No link called "authored" in this scene.'],
    ["Ambiguous edge direction (both < and >).", "Pick one arrow direction."],
  ])("%s", (message, expected) => {
    expect(plainDiagnostic(message)).toBe(expected);
  });

  it("keeps a message it doesn't know", () => {
    expect(plainDiagnostic("Something else went wrong.")).toBe("Something else went wrong.");
  });
});
