import { describe, expect, it } from "vitest";

import { ASK_ROW_ID, wantsAsk, withAskRow } from "./askRow";

import type { CommandCandidate } from "@/entities/query/command/text";

const row = { id: "text:dim", disabled: false, commands: [{ family: "traversal" }] } as unknown as CommandCandidate;

describe("the Ask row", () => {
  it("is offered for a request of two words or more, never a handle", () => {
    expect(wantsAsk("make a timeline")).toBe(true);
    expect(wantsAsk("releases")).toBe(false);
    expect(wantsAsk("@myquery")).toBe(false);
  });

  it("sits last and must be picked beside a row that could run, so it never takes the highlight", () => {
    const rows = withAskRow([row], "grow the graph", true);
    expect(rows.map((candidate) => [candidate.id, candidate.resolution])).toEqual([
      ["text:dim", undefined],
      [ASK_ROW_ID, "fuzzy"],
    ]);
  });

  it("acts on Enter when nothing else could run", () => {
    expect(withAskRow([], "grow the graph", true).map((candidate) => [candidate.id, candidate.resolution])).toEqual([
      [ASK_ROW_ID, "explicit"],
    ]);
  });

  it("is not offered where asking is off", () => {
    expect(withAskRow([row], "grow the graph", false)).toEqual([row]);
  });
});
