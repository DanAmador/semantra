import { describe, expect, it } from "vitest";

import {
  applyHandleFirstTiebreak,
  applyPowerGatedEmptySceneBoost,
} from "./powerDial";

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

describe("applyPowerGatedEmptySceneBoost (§3.3 part a)", () => {
  const candidates = [candidate("a"), candidate("b"), candidate("c")];

  it("power off: delegates to boostEmptySceneSuggestions unchanged", () => {
    // All rows are Traversal, so the split degenerates to "all advanced"; still proves delegation via identical output on a non-empty scene.
    const result = applyPowerGatedEmptySceneBoost(candidates, false, false);
    expect(result.map((c) => c.id)).toEqual(["a", "b", "c"]);
  });

  it("power on: skips the Advanced demotion entirely, even when the scene is empty", () => {
    const mixed = [
      candidate("template-find", { group: "Structural" }),
      candidate("grammar-1", { group: "Traversal" }),
      candidate("grammar-2", { group: "Traversal" }),
    ];
    const result = applyPowerGatedEmptySceneBoost(mixed, true, true);
    // Untouched, identity order preserved, no primary/advanced reshuffle.
    expect(result.map((c) => c.id)).toEqual([
      "template-find",
      "grammar-1",
      "grammar-2",
    ]);
  });

  it("power off + empty scene: still applies the existing demotion (streamline default)", () => {
    const mixed = [
      candidate("grammar-1", { group: "Traversal" }),
      candidate("template-find", { group: "Structural" }),
    ];
    const result = applyPowerGatedEmptySceneBoost(mixed, true, false);
    expect(result[0].id).toBe("template-find");
    expect(result[1].id).toBe("grammar-1");
  });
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
