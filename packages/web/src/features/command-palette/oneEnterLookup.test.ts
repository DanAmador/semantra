import { describe, expect, it } from "vitest";

import {
  entityEnterRuns,
  entityPinOf,
  isOneEnterRow,
  isPendingEntityRow,
  neighbourhoodLookupCommand,
  oneEnterFooterText,
  prepareEntityRows,
} from "./oneEnterLookup";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type { CommandCandidate } from "@/entities/query/command/text";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import type { ConnectorId } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT, type RemoteOperation } from "@/entities/query/model/remoteQuery";

const ADA = { id: "Q7259", label: "Ada Lovelace", description: "English mathematician" };

const remote = (operation: RemoteOperation, explanation = "x"): QueryCommand => ({
  family: "remote",
  proposal: proposalForPlan(
    {
      kind: "remote",
      connectorId: "wikidata" as ConnectorId,
      sourceId: "wd-1",
      sourceName: "Wikidata",
      operation,
    },
    explanation
  ),
});

const depth0Lookup = remote(
  { kind: "lookup", entity: ADA, depth: 0, direction: "both", limit: LOOKUP_LIMIT_DEFAULT },
  "Bring Ada Lovelace into the Scene from Wikidata."
);

/** The row shape the connector's entity search mints (see `wikidataConnector/search.ts`). */
const entityRow = (commands: QueryCommand[] = [depth0Lookup]): CommandCandidate => ({
  id: "wikidata-search:Q7259",
  label: "Ada Lovelace",
  hint: "Q7259 · English mathematician",
  group: "Structural",
  confidence: 0.97,
  program: { sourceText: "Ada Lovelace", statements: [] },
  commands,
  diagnostics: [],
  chips: [{ kind: "query", label: "Ada Lovelace" }],
  disabled: false,
});

describe("neighbourhoodLookupCommand", () => {
  it("turns a depth-0 lookup into the same entity at depth 1", () => {
    const next = neighbourhoodLookupCommand(depth0Lookup);
    if (next.family !== "remote") throw new Error("expected a remote command");
    expect(next.proposal.plan.operation).toEqual({
      kind: "lookup",
      entity: ADA,
      depth: 1,
      direction: "both",
      limit: LOOKUP_LIMIT_DEFAULT,
    });
    // Printer-derived, so the one-Enter query and a typed `find … depth 1` share one id.
    expect(next.proposal.canonicalText).toBe("find Ada Lovelace (Q7259) depth 1");
    expect(next.proposal.explanation).toBe("Bring Ada Lovelace and its neighbors from Wikidata.");
    expect(next.proposal.unresolved).toEqual([]);
  });

  it("keeps the source binding the row was searched against", () => {
    const next = neighbourhoodLookupCommand(depth0Lookup);
    if (next.family !== "remote") throw new Error("expected a remote command");
    expect(next.proposal.plan).toMatchObject({
      connectorId: "wikidata",
      sourceId: "wd-1",
      sourceName: "Wikidata",
    });
  });

  it("leaves anything that is not a depth-0 lookup untouched", () => {
    const deeper = remote({
      kind: "lookup",
      entity: ADA,
      depth: 2,
      direction: "both",
      limit: LOOKUP_LIMIT_DEFAULT,
    });
    const path = remote({ kind: "path", sources: [ADA], targets: [{ id: "Q5", label: "human" }] });
    const traversal: QueryCommand = { family: "traversal", kind: "hideKind", nodeKind: "human" };
    expect(neighbourhoodLookupCommand(deeper)).toBe(deeper);
    expect(neighbourhoodLookupCommand(path)).toBe(path);
    expect(neighbourhoodLookupCommand(traversal)).toBe(traversal);
  });
});

describe("prepareEntityRows", () => {
  const HOST = "wd-1";

  describe('"run" (a plain search whose results answer the current text)', () => {
    it("makes an entity row carry the neighbourhood lookup", () => {
      const original = entityRow();
      const [row] = prepareEntityRows([original], { mode: "run", lookupHostSourceId: HOST });
      expect(row!.id).toBe("wikidata-search:Q7259");
      expect(row!.commands).toHaveLength(1);
      const [command] = row!.commands;
      if (command?.family !== "remote") throw new Error("expected a remote command");
      expect(command.proposal.plan.operation).toMatchObject({ kind: "lookup", depth: 1 });
      // The row's own identity and description are unchanged: only what Enter does moves.
      expect(row!.hint).toBe("Q7259 · English mathematician");
      expect(row!.label).toBe("Ada Lovelace");
      expect(row!.chips).toEqual(original.chips);
    });

    it("brands the rewritten row, and only it, as a one-Enter row", () => {
      const original = entityRow();
      const [row] = prepareEntityRows([original], { mode: "run", lookupHostSourceId: HOST });
      expect(isOneEnterRow(row)).toBe(true);
      expect(isPendingEntityRow(row)).toBe(false);
      expect(isOneEnterRow(original)).toBe(false);
      expect(isOneEnterRow(undefined)).toBe(false);
      // A structurally identical copy is not the row the palette minted.
      expect(isOneEnterRow({ ...row! })).toBe(false);
    });

    it("returns the same row object for the same input row (stable across re-assembly)", () => {
      const original = entityRow();
      const opts = { mode: "run", lookupHostSourceId: HOST } as const;
      expect(prepareEntityRows([original], opts)[0]).toBe(prepareEntityRows([original], opts)[0]);
    });

    it("leaves a row with nothing to widen unchanged and unbranded", () => {
      const commandless = entityRow([]);
      const [row] = prepareEntityRows([commandless], { mode: "run", lookupHostSourceId: HOST });
      expect(row).toBe(commandless);
      expect(isOneEnterRow(row)).toBe(false);
      expect(entityPinOf(row)).toBeUndefined();
    });
  });

  describe('"pending" (the rows answer an OLDER text; a newer search is still out)', () => {
    it("keeps the row visible and selectable but runs nothing and pins nothing", () => {
      const [row] = prepareEntityRows([entityRow()], { mode: "pending", lookupHostSourceId: HOST });
      expect(isPendingEntityRow(row)).toBe(true);
      expect(isOneEnterRow(row)).toBe(false);
      expect(entityPinOf(row)).toBeUndefined();
      // Still depth 0: a stale row must never have been widened into a run.
      const [command] = row!.commands;
      expect(command?.family === "remote" && command.proposal.plan.operation).toMatchObject({ depth: 0 });
    });
  });

  describe('"pin" (grammar or connection input: the row picks one term of a larger phrase)', () => {
    it("passes the row through unwidened", () => {
      const original = entityRow();
      const [row] = prepareEntityRows([original], { mode: "pin", lookupHostSourceId: HOST });
      expect(row).toBe(original);
      expect(isOneEnterRow(row)).toBe(false);
      expect(isPendingEntityRow(row)).toBe(false);
    });
  });

  describe("pinning (what Tab, and Enter in grammar input, insert)", () => {
    it("pins the row's own lookup entity as a `Label (Id)` ref, whatever the row id's scheme", () => {
      const imported: CommandCandidate = {
        ...entityRow([
          remote({
            kind: "lookup",
            entity: { id: "n1", label: "Ada" },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          }),
        ]),
        id: "imported-lookup:n1",
      };
      for (const mode of ["run", "pin"] as const) {
        const [row] = prepareEntityRows([imported], { mode, lookupHostSourceId: HOST });
        expect(entityPinOf(row)).toEqual({ id: "n1", label: "Ada", text: "Ada (n1)" });
      }
    });

    it("offers no pin when the pinned text would re-resolve against a different source", () => {
      // The pinned phrase is re-parsed against the palette's lookup host; a row searched
      // from another source would resolve its id against the wrong connector.
      const [row] = prepareEntityRows([entityRow()], { mode: "run", lookupHostSourceId: "other" });
      expect(isOneEnterRow(row)).toBe(true);
      expect(entityPinOf(row)).toBeUndefined();
      const [noHost] = prepareEntityRows([entityRow()], { mode: "run", lookupHostSourceId: undefined });
      expect(entityPinOf(noHost)).toBeUndefined();
    });

    it("offers no pin for an id the `Label (Id)` notation cannot carry", () => {
      const spaced = entityRow([
        remote({
          kind: "lookup",
          entity: { id: "src/app.py::main", label: "main" },
          depth: 0,
          direction: "both",
          limit: LOOKUP_LIMIT_DEFAULT,
        }),
      ]);
      const withSpace = entityRow([
        remote({
          kind: "lookup",
          entity: { id: "node one", label: "One" },
          depth: 0,
          direction: "both",
          limit: LOOKUP_LIMIT_DEFAULT,
        }),
      ]);
      expect(entityPinOf(prepareEntityRows([spaced], { mode: "pin", lookupHostSourceId: HOST })[0])).toEqual({
        id: "src/app.py::main",
        label: "main",
        text: "main (src/app.py::main)",
      });
      expect(
        entityPinOf(prepareEntityRows([withSpace], { mode: "pin", lookupHostSourceId: HOST })[0])
      ).toBeUndefined();
    });
  });
});

describe("entityEnterRuns", () => {
  const plain = {
    isVerbLessQuery: true,
    hasPropertyPhraseText: false,
    hasCommittedPillBeforeCaret: false,
  };

  it("is true for a bare, verb-less entity search", () => {
    expect(entityEnterRuns({ ...plain, query: "Ada Lovelace" })).toBe(true);
  });

  it("is false for grammar input (find / path / find X where)", () => {
    expect(entityEnterRuns({ ...plain, query: "find Ada", isVerbLessQuery: false })).toBe(false);
  });

  it("is false once the input shows a connection (property phrase or a pill already followed by text)", () => {
    expect(entityEnterRuns({ ...plain, query: "Ada employer", hasPropertyPhraseText: true })).toBe(false);
    expect(entityEnterRuns({ ...plain, query: "Ada (Q1) x", hasCommittedPillBeforeCaret: true })).toBe(false);
  });

  // Review I2: the remote-verb check alone let every other command read as a bare name, so
  // `detach Wikidata` + Enter fetched Q2013's neighbourhood instead of detaching.
  it.each([
    "detach Wikidata",
    "disconnect Wikidata",
    "load Wikidata",
    "attach Wikidata",
    "connect Wikidata",
    "semantic climate",
    "hide human",
    "highlight kind:human",
    "label Ada",
    "dim human",
    "attract human",
    "not human",
    "@q1",
    "Ada Lovelace +1 neighbor",
    "kind:human",
  ])("is false for command input: %s", (query) => {
    expect(entityEnterRuns({ ...plain, query })).toBe(false);
  });
});

describe("oneEnterFooterText", () => {
  it("says what Enter will bring in, short enough for the footer", () => {
    const [row] = prepareEntityRows([entityRow()], { mode: "run", lookupHostSourceId: "wd-1" });
    expect(oneEnterFooterText(row!)).toBe("Bring Ada Lovelace and its neighbors");
  });

  it("has nothing to say about a row that does not run a lookup", () => {
    expect(oneEnterFooterText(entityRow([]))).toBeUndefined();
  });
});
