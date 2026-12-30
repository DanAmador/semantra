import { describe, expect, it } from "vitest";

import { applyHandleFirstTiebreak } from "./powerDial";

import type { CommandCandidate, QueryTextStatement } from "@/entities/query/command/text";

const statement = (
  overrides: Partial<QueryTextStatement> = {}
): QueryTextStatement => ({
  sourceText: "",
  sourceLabel: "",
  effectors: [],
  diagnostics: [],
  commands: [],
  chips: [],
  disabled: false,
  ...overrides,
});

/** A plain (non-`@handle`) candidate, no `byQueryResult` source anywhere. */
const candidate = (
  id: string,
  overrides: Partial<CommandCandidate> = {}
): CommandCandidate => ({
  id,
  label: id,
  group: "Traversal",
  confidence: 1,
  program: { sourceText: "", statements: [statement()] },
  commands: [],
  diagnostics: [],
  chips: [],
  disabled: false,
  ...overrides,
});

/** A `@handle` completion row; `resolveRef` is the only producer of a `byQueryResult` Source, the signal this module reuses to identify handle rows without importing parser internals. */
const handleCandidate = (id: string, handle: string): CommandCandidate =>
  candidate(id, {
    label: `apply @${handle}`,
    program: {
      sourceText: `@${handle}`,
      statements: [
        statement({
          sourceLabel: `@${handle}`,
          source: { kind: "byQueryResult", queryId: `named:${handle}` },
        }),
      ],
    },
  });

describe("applyHandleFirstTiebreak (§3.3 part b)", () => {
  const rows = [
    candidate("entity-1"),
    handleCandidate("handle-1", "ada"),
    candidate("entity-2"),
    handleCandidate("handle-2", "rag"),
  ];

  it("power off: identity, no reorder", () => {
    const result = applyHandleFirstTiebreak(rows, false);
    expect(result.map((c) => c.id)).toEqual([
      "entity-1",
      "handle-1",
      "entity-2",
      "handle-2",
    ]);
  });

  it("power on: handle rows move first, preserving relative order within each group (stable partition)", () => {
    const result = applyHandleFirstTiebreak(rows, true);
    expect(result.map((c) => c.id)).toEqual([
      "handle-1",
      "handle-2",
      "entity-1",
      "entity-2",
    ]);
  });

  it("power on: does not mutate the input array or the ranked D7 order within each group", () => {
    const before = rows.map((c) => c.id);
    applyHandleFirstTiebreak(rows, true);
    expect(rows.map((c) => c.id)).toEqual(before);
  });

  it("power on with no handle rows: identity", () => {
    const noHandles = [candidate("x"), candidate("y")];
    const result = applyHandleFirstTiebreak(noHandles, true);
    expect(result.map((c) => c.id)).toEqual(["x", "y"]);
  });
});
