import { describe, expect, it } from "vitest";

import {
  adoptedSelectionIndex,
  followedSelectionAnchor,
  paletteSelectionAnchor,
  resolvePaletteSelection,
  resolvePaletteSelectionIndex,
} from "./paletteSelection";

import { type CommandCandidate } from "@/entities/query/command/text";

const row = (id: string, disabled = false) => ({ id, disabled }) as CommandCandidate;
const isRunnable = (candidate: CommandCandidate) => !candidate.disabled;

const PROPERTIES = [row("triple-property-place-of-birth"), row("triple-property-country")];
const PROPOSAL = row("remote-proposal");

describe("resolvePaletteSelectionIndex", () => {
  it("points at the first runnable row when the user has not navigated", () => {
    expect(
      resolvePaletteSelectionIndex({
        suggestions: PROPERTIES,
        anchor: null,
        resetKey: "human (Q5) ",
        isRunnable,
      })
    ).toBe(0);
  });

  it("hands the default to a row that arrives at the head of the list", () => {
    // The proposal row prepending is the whole async event this module exists for.
    expect(
      resolvePaletteSelectionIndex({
        suggestions: [PROPOSAL, ...PROPERTIES],
        anchor: null,
        resetKey: "human (Q5) ",
        isRunnable,
      })
    ).toBe(0);
  });

  it("keeps an anchored row on the SAME row when a new row prepends", () => {
    const anchor = { resetKey: "human (Q5) ", id: "triple-property-country", picked: true };
    expect(
      resolvePaletteSelectionIndex({ suggestions: PROPERTIES, anchor, resetKey: "human (Q5) ", isRunnable })
    ).toBe(1);
    expect(
      resolvePaletteSelectionIndex({
        suggestions: [PROPOSAL, ...PROPERTIES],
        anchor,
        resetKey: "human (Q5) ",
        isRunnable,
      })
    ).toBe(2);
  });

  it("drops an anchor taken against different input", () => {
    // The list is answering a different question now, so the old pick is meaningless.
    expect(
      resolvePaletteSelectionIndex({
        suggestions: [PROPOSAL, ...PROPERTIES],
        anchor: { resetKey: "human (Q5", id: "triple-property-country", picked: true },
        resetKey: "human (Q5) ",
        isRunnable,
      })
    ).toBe(0);
  });

  it("falls back to the default when the anchored row has vanished or stopped being runnable", () => {
    expect(
      resolvePaletteSelectionIndex({
        suggestions: [PROPOSAL],
        anchor: { resetKey: "q", id: "triple-property-country", picked: true },
        resetKey: "q",
        isRunnable,
      })
    ).toBe(0);
    expect(
      resolvePaletteSelectionIndex({
        suggestions: [PROPOSAL, row("triple-property-country", true)],
        anchor: { resetKey: "q", id: "triple-property-country", picked: true },
        resetKey: "q",
        isRunnable,
      })
    ).toBe(0);
  });

  it("returns 0 for a list with nothing runnable in it, rather than -1", () => {
    expect(
      resolvePaletteSelectionIndex({
        suggestions: [row("no-match-note", true)],
        anchor: null,
        resetKey: "q",
        isRunnable,
      })
    ).toBe(0);
    expect(
      resolvePaletteSelectionIndex({ suggestions: [], anchor: null, resetKey: "q", isRunnable })
    ).toBe(0);
  });
});

describe("adoptedSelectionIndex", () => {
  const suggestions = [PROPOSAL, ...PROPERTIES, row("wikidata-search:Q5")];

  it("adopts a genuine cmdk-initiated move", () => {
    expect(
      adoptedSelectionIndex({
        suggestions,
        value: "triple-property-country",
        activeId: "remote-proposal",
        isRunnable,
      })
    ).toBe(2);
  });

  it("ignores cmdk echoing the row we already point at", () => {
    // Adopting an echo would mint a selection anchor out of nothing, freezing an arriving
    // default action out of the list forever after.
    expect(
      adoptedSelectionIndex({
        suggestions,
        value: "remote-proposal",
        activeId: "remote-proposal",
        isRunnable,
      })
    ).toBeNull();
  });

  it("ignores an echo of a MIXED-CASE row id", () => {
    // The echo guard and the row lookup must use one comparison. cmdk 1.1.1 normalises
    // announced values with `.trim()` only, but ids are not all lower-case
    // (`wikidata-search:Q5`), so a case-sensitive guard beside a case-insensitive lookup
    // would let an echo through the moment cmdk lower-cased what it announces.
    expect(
      adoptedSelectionIndex({
        suggestions,
        value: "wikidata-search:q5",
        activeId: "wikidata-search:Q5",
        isRunnable,
      })
    ).toBeNull();
  });

  it("ignores a value naming a row the selection resolver would reject", () => {
    // `resolvePaletteSelectionIndex` silently refuses a non-runnable anchor and falls back
    // to the default row. Adopting one therefore leaves `activeId` unchanged, cmdk's
    // `value`-prop effect never re-fires, and cmdk's highlight stays on a row the footer
    // and Enter do not point at: the visible half of the invariant, broken.
    expect(
      adoptedSelectionIndex({
        suggestions: [PROPOSAL, row("no-match-note", true)],
        value: "no-match-note",
        activeId: "remote-proposal",
        isRunnable,
      })
    ).toBeNull();
  });

  it("ignores a value naming no row at all", () => {
    expect(
      adoptedSelectionIndex({ suggestions, value: "gone", activeId: "remote-proposal", isRunnable })
    ).toBeNull();
  });
});

describe("paletteSelectionAnchor", () => {
  it("records the row's id against the input text it was picked on, as a pick", () => {
    expect(paletteSelectionAnchor(PROPERTIES, 1, "human (Q5) ")).toEqual({
      resetKey: "human (Q5) ",
      id: "triple-property-country",
      picked: true,
    });
  });

  it("is null for a position holding no row", () => {
    expect(paletteSelectionAnchor(PROPERTIES, 7, "q")).toBeNull();
    expect(paletteSelectionAnchor([], 0, "q")).toBeNull();
  });
});

describe("N1 (round 3). resolvePaletteSelection never defaults to a fuzzy guess", () => {
  const fuzzy = { ...row("text:primary:Dim Sum"), resolution: "fuzzy" } as CommandCandidate;
  const sure = { ...row("text:primary:dim human"), resolution: "exact" } as CommandCandidate;
  const entity = row("wikidata-search:Q1");

  it("skips a fuzzy row for the default", () => {
    expect(
      resolvePaletteSelection({ suggestions: [fuzzy, entity], anchor: null, resetKey: "Dim Sum", isRunnable })
    ).toEqual({ index: 1, picked: false });
  });

  it("defaults to a sure row", () => {
    expect(
      resolvePaletteSelection({ suggestions: [sure, entity], anchor: null, resetKey: "dim human", isRunnable })
    ).toEqual({ index: 0, picked: false });
  });

  it("with nothing sure, falls back to the first row unpicked", () => {
    expect(
      resolvePaletteSelection({ suggestions: [fuzzy], anchor: null, resetKey: "Dim Sum", isRunnable })
    ).toEqual({ index: 0, picked: false });
  });

  it("a fuzzy row the user moved to is picked", () => {
    expect(
      resolvePaletteSelection({
        suggestions: [entity, fuzzy],
        anchor: paletteSelectionAnchor([entity, fuzzy], 1, "Dim Sum"),
        resetKey: "Dim Sum",
        isRunnable,
      })
    ).toEqual({ index: 1, picked: true });
  });
});

describe("N2 (round 4). Following a row moves the highlight but never picks it", () => {
  const fuzzy = { ...row("text:primary:Dim Sum"), resolution: "fuzzy" } as CommandCandidate;
  const entity = row("wikidata-search:Q1");
  const suggestions = [entity, fuzzy];

  it("following another row anchors it unpicked", () => {
    const anchor = followedSelectionAnchor({
      current: null,
      suggestions,
      index: 1,
      activeIndex: 0,
      resetKey: "Dim Sum",
    });
    expect(anchor).toEqual({ resetKey: "Dim Sum", id: "text:primary:Dim Sum", picked: false });
    expect(
      resolvePaletteSelection({ suggestions, anchor, resetKey: "Dim Sum", isRunnable })
    ).toEqual({ index: 1, picked: false });
  });

  it("following the row already highlighted changes nothing: the fallback row stays unpicked", () => {
    expect(
      followedSelectionAnchor({
        current: null,
        suggestions: [fuzzy],
        index: 0,
        activeIndex: 0,
        resetKey: "Dim Sum",
      })
    ).toBeNull();
  });

  it("following the row already highlighted keeps a pick made with the arrow keys", () => {
    const picked = paletteSelectionAnchor(suggestions, 1, "Dim Sum");
    expect(
      followedSelectionAnchor({ current: picked, suggestions, index: 1, activeIndex: 1, resetKey: "Dim Sum" })
    ).toBe(picked);
  });

  it("following away from a picked row drops the pick", () => {
    const picked = paletteSelectionAnchor(suggestions, 1, "Dim Sum");
    expect(
      followedSelectionAnchor({ current: picked, suggestions, index: 0, activeIndex: 1, resetKey: "Dim Sum" })
    ).toEqual({ resetKey: "Dim Sum", id: "wikidata-search:Q1", picked: false });
  });

  it("is null for a position holding no row", () => {
    expect(
      followedSelectionAnchor({ current: null, suggestions, index: 7, activeIndex: 0, resetKey: "q" })
    ).toBeNull();
  });
});
