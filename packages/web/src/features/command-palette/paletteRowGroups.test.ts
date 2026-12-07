import { describe, expect, it } from "vitest";

import {
  CONNECT_GROUP_HEADING,
  paletteRowGroups,
} from "./paletteRowGroups";

import { type CommandCandidate } from "@/entities/query/command/text";

const row = (id: string) => ({ id }) as CommandCandidate;

const PROPOSAL = row("remote-proposal");
const PROPERTIES = [row("triple-property-place-of-birth"), row("triple-property-country")];

describe("paletteRowGroups", () => {
  it("leaves a list with no property rows as one unlabelled group", () => {
    const rows = [PROPOSAL, row("wikidata-search:Q5"), row("template-path")];
    expect(paletteRowGroups(rows)).toEqual([{ key: "all", rows }]);
  });

  it("puts the default action above the property rows, under a heading", () => {
    expect(paletteRowGroups([PROPOSAL, ...PROPERTIES])).toEqual([
      { key: "default-action", rows: [PROPOSAL] },
      { key: "connect", heading: CONNECT_GROUP_HEADING, rows: PROPERTIES },
    ]);
  });

  // The shape has to be the same before and after the proposal arrives, or cmdk unmounts
  // the property rows to move them between groups and re-selects the first item, throwing
  // away whatever the user had arrowed to.
  it("keeps both groups even before there is a default action, and holds the heading back", () => {
    expect(paletteRowGroups(PROPERTIES)).toEqual([
      { key: "default-action", rows: [] },
      { key: "connect", rows: PROPERTIES },
    ]);
    expect(paletteRowGroups(PROPERTIES).map((group) => group.key)).toEqual(
      paletteRowGroups([PROPOSAL, ...PROPERTIES]).map((group) => group.key)
    );
  });

  it("never rearranges rows: a property row among other rows falls back to the flat list", () => {
    const rows = [PROPOSAL, PROPERTIES[0]!, row("wikidata-search:Q5")];
    expect(paletteRowGroups(rows)).toEqual([{ key: "all", rows }]);
  });

  it("is safe on an empty list", () => {
    expect(paletteRowGroups([])).toEqual([{ key: "all", rows: [] }]);
  });
});

describe("CONNECT_GROUP_HEADING", () => {
  // Standing owner ruling on user-visible copy, plus this card's ban on engine words.
  it("is plain language: no em dash, no engine vocabulary", () => {
    expect(CONNECT_GROUP_HEADING).not.toContain("—");
    expect(CONNECT_GROUP_HEADING.toLowerCase()).not.toMatch(/slot|predicate|triple/);
  });
});

describe("paletteRowGroups with an empty list", () => {
  it("still returns one unlabelled group for an empty list", () => {
    expect(paletteRowGroups([])).toEqual([{ key: "all", rows: [] }]);
  });
});
