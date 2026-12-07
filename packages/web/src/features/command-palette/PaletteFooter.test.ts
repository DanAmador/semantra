import { describe, expect, it } from "vitest";

import { prepareEntityRows } from "./oneEnterLookup";
import { isTabMeaningful, paletteFooterText } from "./PaletteFooter";

import { type CommandCandidate } from "@/entities/query/command/text";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import type { ConnectorId } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";

/** An entity-search row as the connector mints it (depth-0 lookup), before any rewrite. */
const entityRow = (): CommandCandidate => ({
  id: "wikidata-search:Q7259",
  label: "Ada Lovelace",
  hint: "Q7259 · English mathematician",
  group: "Structural",
  confidence: 0.97,
  program: { sourceText: "Ada Lovelace", statements: [] },
  commands: [
    {
      family: "remote",
      proposal: proposalForPlan(
        {
          kind: "remote",
          connectorId: "wikidata" as ConnectorId,
          sourceId: "wd-1",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q7259", label: "Ada Lovelace" },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
        "Bring Ada Lovelace into the Scene from Wikidata."
      ),
    },
  ],
  diagnostics: [],
  chips: [{ kind: "query", label: "Ada Lovelace" }],
  disabled: false,
});


const candidate = (id: string) => ({ id, commands: [] }) as unknown as CommandCandidate;

/** The row as the plain-search list offers it, from the lookup host's own source. */
const oneEnter = () => prepareEntityRows([entityRow()], { mode: "run", lookupHostSourceId: "wd-1" })[0]!;

describe("isTabMeaningful (CK5 advertised-key honesty)", () => {
  it("is false when there is no active suggestion", () => {
    expect(isTabMeaningful(undefined, false)).toBe(false);
    expect(isTabMeaningful(undefined, true)).toBe(false);
  });

  it("is true for template / descriptor rows regardless of triple slot", () => {
    for (const id of [
      "template-descriptor-neighbors",
      "template-path-disambiguate",
      "template-path",
      "template-select-neighbors",
      "template-highlight-kind",
    ]) {
      expect(isTabMeaningful(candidate(id), false)).toBe(true);
    }
  });

  it("gates triple-/wikidata-search rows on being inside a triple slot", () => {
    expect(isTabMeaningful(candidate("triple-property-birthplace"), true)).toBe(true);
    expect(isTabMeaningful(candidate("wikidata-search:Q42"), true)).toBe(true);
    // Outside a triple slot these fall through to a no-op Tab branch.
    expect(isTabMeaningful(candidate("triple-property-birthplace"), false)).toBe(false);
    expect(isTabMeaningful(candidate("wikidata-search:Q42"), false)).toBe(false);
  });

  it("is true for a one-Enter entity row outside a triple slot: Tab pins it (#60)", () => {
    expect(isTabMeaningful(oneEnter(), false)).toBe(true);
  });

  it("is false where Tab would corrupt the input or pin a stale entity (#60 review I1, I3)", () => {
    // Another source's row: its pinned ref would re-resolve against the wrong connector.
    const [otherSource] = prepareEntityRows([entityRow()], { mode: "run", lookupHostSourceId: "other" });
    expect(isTabMeaningful(otherSource, false)).toBe(false);
    expect(isTabMeaningful(otherSource, true)).toBe(false);
    // A row that still answers the previous text.
    const [pending] = prepareEntityRows([entityRow()], { mode: "pending", lookupHostSourceId: "wd-1" });
    expect(isTabMeaningful(pending, false)).toBe(false);
    expect(isTabMeaningful(pending, true)).toBe(false);
  });

  it("is false for a plain non-template row", () => {
    expect(isTabMeaningful(candidate("remote-proposal"), false)).toBe(false);
    expect(isTabMeaningful(candidate("remote-proposal"), true)).toBe(false);
  });
});

describe("paletteFooterText", () => {
  const row = (id: string, label: string, hint?: string) =>
    ({ id, label, ...(hint === undefined ? {} : { hint }) }) as CommandCandidate;

  it("prefers the LABEL for the default-action row, whose hint is the canonical query text", () => {
    expect(
      paletteFooterText(
        row("remote-proposal", "Bring human into the Scene from Wikidata.", "find human (Q5)")
      )
    ).toBe("Bring human into the Scene from Wikidata.");
  });

  it("prefers the hint for every other row", () => {
    expect(paletteFooterText(row("triple-property-country", "country", 'Connect by "country"')))
      .toBe('Connect by "country"');
  });

  it("falls back to the other field when its preferred one is missing", () => {
    expect(paletteFooterText(row("remote-proposal", "", "find human (Q5)"))).toBe("find human (Q5)");
    expect(paletteFooterText(row("triple-property-country", "country"))).toBe("country");
  });

  it("says a Scene node row selects and frames it, not its kind (#80)", () => {
    expect(paletteFooterText(row("scene-node:svc", "TranslationService", "code"))).toBe(
      "Select and frame TranslationService"
    );
  });
});

describe("paletteFooterText — one-Enter entity rows (#60)", () => {
  it("says what Enter will bring in, not the entity's description, short enough not to clip", () => {
    expect(paletteFooterText(oneEnter())).toBe("Bring Ada Lovelace and its neighbors");
  });

  it("says a held row is still catching up, since Enter does nothing there", () => {
    const [pending] = prepareEntityRows([entityRow()], { mode: "pending", lookupHostSourceId: "wd-1" });
    expect(paletteFooterText(pending!)).toBe("Still searching for what you typed");
  });

  it("keeps the description for an entity row that pins (multi-term input)", () => {
    expect(paletteFooterText(entityRow())).toBe("Q7259 · English mathematician");
  });
});

describe("N1 (round 3). paletteFooterText on a guessed row", () => {
  const guess = {
    id: "text:primary:Dim Sum",
    label: "dim entity:Samuel Beckett",
    hint: "Dim Samuel Beckett",
    resolution: "fuzzy",
  } as CommandCandidate;

  it("says Enter won't run it until it is picked", () => {
    expect(paletteFooterText(guess, false)).toBe("Dim Samuel Beckett. Pick it with ↑↓ to run it.");
  });

  it("reads as usual once picked", () => {
    expect(paletteFooterText(guess, true)).toBe("Dim Samuel Beckett");
  });

  it("a sure row reads as usual unpicked", () => {
    expect(paletteFooterText({ ...guess, resolution: "exact" }, false)).toBe("Dim Samuel Beckett");
  });
});
