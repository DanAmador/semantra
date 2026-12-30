import { describe, expect, it } from "vitest";

import { assembleSuggestions } from "./assembleSuggestions";
import { paletteRowGroups } from "./paletteRowGroups";
import { isSceneNodeRow, sceneNodeIdOf, sceneNodeRows } from "./sceneNodeRows";

import type { CommandCandidate } from "@/entities/query/command/text";

const entities = [
  { id: "a", label: "Payment Services", type: "folder" },
  { id: "b", label: "services", type: "folder" },
  { id: "c", label: "Services Mesh", type: "module" },
  { id: "d", label: "Customer-services", type: "module" },
  { id: "e", label: "Billing", type: "module" },
];

describe("sceneNodeRows (#80)", () => {
  it("matches the label case-insensitively, label first, then prefix, word start, substring", () => {
    const rows = sceneNodeRows("SERVICES", entities);
    expect(rows.map(sceneNodeIdOf)).toEqual(["b", "c", "a", "d"]);
    expect(rows.every(isSceneNodeRow)).toBe(true);
    expect(rows[0]).toMatchObject({ label: "services", hint: "folder", commands: [] });
  });

  it("one or two letters match the start of a word only, and what does not match is not listed", () => {
    expect(sceneNodeRows("se", entities).length).toBeGreaterThan(0);
    expect(sceneNodeRows("er", entities)).toEqual([]);
    expect(sceneNodeRows("payroll", entities)).toEqual([]);
  });

  it("leaves out a node the Scene is not showing, and caps the list", () => {
    expect(sceneNodeRows("services", entities, (id) => id !== "b").map(sceneNodeIdOf)).toEqual([
      "c",
      "a",
      "d",
    ]);
    expect(sceneNodeRows("services", entities, () => true, 2)).toHaveLength(2);
  });
});

const baseInput = {
  queryContext: {
    knownKinds: [],
    knownEdgeTypes: [],
    entities,
    dataSources: [
      { sourceId: "file-1", sourceName: "graphify.json", connectorId: "imported", status: "ready", attached: true },
    ],
    namedQueries: [],
    selectedNodeIds: [],
    selectedEdgeKeys: [],
  } as unknown as Parameters<typeof assembleSuggestions>[0]["queryContext"],
  // A Scene with only a file-backed Dataset: no connector search is bound to the palette.
  canSearchEntities: false,
  entitySuggestions: [],
  entitySearchError: false,
  entitySearchPending: false,
  power: false,
  remoteProposal: { status: "idle" } as Parameters<typeof assembleSuggestions>[0]["remoteProposal"],
  tripleSlot: null,
  propertyPhrases: undefined,
  propertyVocabulary: undefined,
  hasCommittedPropertyPill: false,
  hasPropertyPhraseText: false,
  hasCommittedPillBeforeCaret: false,
  entityLabels: new Map<string, string>(),
  entityEnterRuns: true,
  entitySuggestionsFresh: true,
  lookupHostSourceId: "file-1",
  entityDescriptions: new Map<string, string>(),
} satisfies Omit<Parameters<typeof assembleSuggestions>[0], "query">;

describe("assembleSuggestions with the Scene's own nodes (#80)", () => {
  it("a Scene with only a file-backed Dataset: a typed name lists its node first", () => {
    const rows = assembleSuggestions({ ...baseInput, query: "services" });
    expect(rows[0]).toMatchObject({ id: "scene-node:b", label: "services" });
    expect(rows.filter(isSceneNodeRow).map(sceneNodeIdOf)).toEqual(["b", "c", "a", "d"]);
  });

  it("the node rows lead the source's own results", () => {
    const wikidataRow = {
      id: "wikidata-search:Q55638",
      label: "tertiary sector of the economy",
      group: "Structural",
      confidence: 0.9,
      program: { sourceText: "services", statements: [] },
      commands: [],
      diagnostics: [],
      chips: [],
      disabled: false,
    } as CommandCandidate;
    const rows = assembleSuggestions({
      ...baseInput,
      canSearchEntities: true,
      entityEnterRuns: false,
      entitySuggestions: [wikidataRow],
      query: "services",
    });
    const firstSource = rows.findIndex((row) => row.id === wikidataRow.id);
    expect(firstSource).toBeGreaterThan(0);
    expect(rows.slice(0, firstSource).every(isSceneNodeRow)).toBe(true);
    const groups = paletteRowGroups(rows, "Wikidata");
    expect(groups.map((group) => group.heading)).toEqual(["In this Scene", "From Wikidata"]);
    expect(groups[0]!.rows.every(isSceneNodeRow)).toBe(true);
    expect(groups[1]!.rows.map((row) => row.id)).toEqual([wikidataRow.id]);
  });

  it("does not list nodes under a command or a path", () => {
    expect(assembleSuggestions({ ...baseInput, query: "highlight services" }).some(isSceneNodeRow)).toBe(false);
    expect(assembleSuggestions({ ...baseInput, query: "services to billing" }).some(isSceneNodeRow)).toBe(false);
  });
});

describe("paletteRowGroups (#80)", () => {
  const row = (id: string): CommandCandidate => ({ ...sceneNodeRows("billing", entities)[0]!, id });

  it("names the source over its results when no node of the Scene matches", () => {
    const groups = paletteRowGroups([row("wikidata-search:Q1")], "Wikidata");
    expect(groups).toEqual([{ key: "source", heading: "From Wikidata", rows: [row("wikidata-search:Q1")] }]);
  });

  it("is unchanged without a source name", () => {
    expect(paletteRowGroups([row("wikidata-search:Q1")])).toEqual([
      { key: "all", rows: [row("wikidata-search:Q1")] },
    ]);
  });
});
