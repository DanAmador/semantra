import { describe, expect, it } from "vitest";

import { assembleSuggestions } from "./assembleSuggestions";
import { computeHasCommittedPillBeforeCaret, tripleAttemptState } from "./entityTermAtCaret";
import { noMatchRow } from "./noMatchRow";
import { entityPinOf, isOneEnterRow, isPendingEntityRow } from "./oneEnterLookup";
import { GRAMMAR_TEMPLATES } from "./paletteTemplates";

import type { CommandCandidate } from "@/entities/query/command/text";
import type { CommandEntity } from "@/entities/query/command/text/queryTextTypes";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import {
  WIKIDATA_PROPERTY_PHRASES,
  WIKIDATA_PROPERTY_VOCABULARY,
} from "@/entities/query/lib/wikidataConnector/queryResolver";
import {
  connectorRegistry,
  type ConnectorDefinition,
  type ConnectorId,
} from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { segment } from "@/features/scene/query-explorer/composer/composerSegments";

// A minimal stub connector: this suite calls `assembleSuggestions` directly, never through a
// component that would otherwise trigger real connector registration. It still declares
// `seed`, so the empty-query test below proves #76's point: a seed-capable connector no
// longer brings back a `seed` row.
connectorRegistry.register({
  id: "wikidata",
  label: "Wikidata",
  capabilities: new Set(["seed"]),
  // Also the host the synthesised default-action row resolves through (see the
  // bare-entity-ref describe at the bottom).
  supportsRemoteOperation: (operation: string) => operation === "lookup",
} as unknown as ConnectorDefinition);

// The empty-query and bare-`path` branches return early without touching
// queryContext/remoteProposal/the connector, so those fields are inert
// placeholders; deeper composition is covered by the CommandPalette integration suites.
const baseInput = {
  // `knownKinds` is the scene-kinds tier of PG7's predicate ranking, read straight off the
  // context now instead of off `useOntologySchemaStore` — empty here, set per-case below.
  queryContext: { knownKinds: [] } as unknown as Parameters<
    typeof assembleSuggestions
  >[0]["queryContext"],
  canSearchEntities: false,
  entitySuggestions: [],
  entitySearchError: false,
  entitySearchPending: false,
  power: false,
  remoteProposal: { status: "idle" } as Parameters<
    typeof assembleSuggestions
  >[0]["remoteProposal"],
  tripleSlot: null,
  propertyPhrases: undefined,
  propertyVocabulary: undefined,
  hasCommittedPropertyPill: false,
  hasPropertyPhraseText: false,
  hasCommittedPillBeforeCaret: false,
  entityLabels: new Map<string, string>(),
  entityEnterRuns: false,
  entitySuggestionsFresh: true,
  lookupHostSourceId: "wd-1",
  entityDescriptions: new Map<string, string>(),
} satisfies Omit<Parameters<typeof assembleSuggestions>[0], "query">;

describe("no-match fallback (teaching examples instead of a dead end)", () => {
  const queryContext = {
    knownKinds: ["volcano"],
    knownEdgeTypes: [],
    entities: [{ id: "demo-wikidata:Q16990", label: "Mount Etna" }],
    dataSources: [],
    namedQueries: [],
    selectedNodeIds: [],
    selectedEdgeKeys: [],
  } as unknown as Parameters<typeof assembleSuggestions>[0]["queryContext"];

  it("a natural-language question that matches nothing returns a note plus runnable examples", () => {
    const result = assembleSuggestions({
      ...baseInput,
      power: true,
      queryContext,
      query: "which volcanoes erupted in 2021",
    });
    expect(result.length).toBeGreaterThan(1);
    expect(result[0]).toMatchObject({ id: "no-match-note", disabled: true });
    const byId = new Map(result.map((c) => [c.id, c]));
    expect(byId.get("template-no-match-find")?.program.sourceText).toBe("find Mount Etna");
    expect(byId.get("template-no-match-highlight-kind")?.program.sourceText).toBe(
      "highlight kind:volcano"
    );
    expect(byId.has("template-path")).toBe(true);
  });

  it("without Query syntax it is one plain line, with no grammar under it", () => {
    const query = "which volcanoes erupted in 2021";
    expect(assembleSuggestions({ ...baseInput, queryContext, query })).toMatchObject([
      { id: "no-match-note", label: `No matches for "${query}"`, disabled: true },
    ]);
  });

  // PG8: the fallback used to also require `!tripleSlot`, which suppressed it in exactly
  // the state that needed it most. Derived from the real `segment()`/`tripleAttemptState`
  // machinery (not a hand-written `tripleSlot` literal) so this pins the actual live path:
  // "volcano" is a known kind and self-pills, so "formation" lands in the PREDICATE slot,
  // where it matches no property phrase and leaves the list empty.
  it("PG8: a triple-slot state that produced nothing still gets the teaching rows", () => {
    const query = "volcano formation";
    const caret = query.length;
    const propertyPhrases = ["place of birth", "country"];
    const committedSegments = segment(
      query,
      undefined,
      new Set(["volcano"]),
      undefined,
      propertyPhrases
    );
    const state = tripleAttemptState(query, caret, committedSegments, propertyPhrases);
    // Confirms the mechanism rather than assuming it: this input really is read as a
    // mid-predicate draft, and that draft really matches no property phrase.
    expect(state.tripleSlot).toEqual({ slot: "predicate", draft: "formation", span: [8, 17] });

    const result = assembleSuggestions({
      ...baseInput,
      power: true,
      queryContext,
      query,
      propertyPhrases,
      tripleSlot: state.tripleSlot,
      hasPropertyPhraseText: state.hasPropertyPhraseText,
      hasCommittedPropertyPill: state.hasCommittedPropertyPill,
      hasCommittedPillBeforeCaret: computeHasCommittedPillBeforeCaret(committedSegments, caret),
    });

    expect(result[0]).toMatchObject({ id: "no-match-note", disabled: true });
    expect(result.some((c) => c.id === "template-no-match-highlight-kind")).toBe(true);
    // At least one row the user can actually press Enter on.
    expect(result.some((c) => !c.disabled)).toBe(true);
  });

  // Review finding 1: the comment on the gate used to claim every protected triple-slot
  // state was "non-empty by construction". The SUBJECT slot is not one of them, and this
  // pins the state the corrected comment now describes: bare `volcano` self-pills (known
  // kind), but the pill ends flush at the caret, so `hasCommittedPillBeforeCaret` is false,
  // no `?` row is appended, and the branch returns the entity candidates alone.
  it("review finding 1: the subject slot with no triple intent CAN empty, and gets the rows", () => {
    const query = "volcano";
    const caret = query.length;
    const propertyPhrases = ["place of birth", "country"];
    const committedSegments = segment(
      query,
      undefined,
      new Set(["volcano"]),
      undefined,
      propertyPhrases
    );
    const state = tripleAttemptState(query, caret, committedSegments, propertyPhrases);
    // The mechanism, not an assumption: this really is the subject slot, and the narrow
    // caret-scoped signal really is false here (so `hasTripleIntent` is false).
    expect(state.tripleSlot).toEqual({ slot: "subject", draft: "volcano", span: [0, 7] });
    expect(computeHasCommittedPillBeforeCaret(committedSegments, caret)).toBe(false);

    const result = assembleSuggestions({
      ...baseInput,
      power: true,
      queryContext,
      query,
      propertyPhrases,
      tripleSlot: state.tripleSlot,
      entitySuggestions: [], // the search came back with nothing
      hasPropertyPhraseText: state.hasPropertyPhraseText,
      hasCommittedPropertyPill: state.hasCommittedPropertyPill,
      hasCommittedPillBeforeCaret: computeHasCommittedPillBeforeCaret(committedSegments, caret),
    });
    expect(result[0]).toMatchObject({ id: "no-match-note", disabled: true });
    expect(result.some((c) => !c.disabled)).toBe(true);
  });

  // Review finding 3: `entitySuggestions === []` means two different things, and only one
  // of them is "no matches". While a search is scheduled or in flight the palette must not
  // substitute rows the user can press Enter on — that runs a query they never typed.
  it("review finding 3: holds the rows back while the entity search is still in flight", () => {
    const result = assembleSuggestions({
      ...baseInput,
      queryContext,
      query: "volcano",
      tripleSlot: { slot: "subject", draft: "volcano", span: [0, 7] },
      entitySuggestions: [],
      entitySearchPending: true,
    });
    expect(result).toEqual([]);
  });

  // Review finding 2: the outage banner and this note contradicted each other — the note
  // reports a result for a search that never completed. The examples stay (still the useful
  // thing to offer); the claim goes.
  it("review finding 2: a FAILED search keeps the examples but drops the 'no matches' note", () => {
    const result = assembleSuggestions({
      ...baseInput,
      power: true,
      queryContext,
      query: "volcano",
      tripleSlot: { slot: "subject", draft: "volcano", span: [0, 7] },
      entitySuggestions: [],
      entitySearchError: true,
    });
    expect(result.some((c) => c.id === "no-match-note")).toBe(false);
    expect(result.some((c) => c.id === "template-no-match-highlight-kind")).toBe(true);
    expect(result.some((c) => !c.disabled)).toBe(true);
  });

  it("PG8: the note names the input in plain language, not as a failed command", () => {
    const result = assembleSuggestions({
      ...baseInput,
      queryContext,
      query: "volcano formation",
    });
    expect(result[0]?.label).toBe('No matches for "volcano formation"');
  });

  // The other half of the gate, kept: a proposal mid-flight or errored has its own banner
  // above the list, so teaching rows would talk over it.
  it.each(["resolving", "error"] as const)(
    "stays silent while a remote proposal is %s (its banner answers)",
    (status) => {
      const result = assembleSuggestions({
        ...baseInput,
        queryContext,
        query: "which volcanoes erupted in 2021",
        remoteProposal: { status, message: "boom" } as unknown as Parameters<
          typeof assembleSuggestions
        >[0]["remoteProposal"],
      });
      expect(result.some((c) => c.id === "no-match-note")).toBe(false);
    }
  );

  it("stays silent while a remote proposal is ready (the card answers, not the fallback)", () => {
    const result = assembleSuggestions({
      ...baseInput,
      queryContext,
      query: "which volcanoes erupted in 2021",
      remoteProposal: {
        status: "ready",
        proposal: {
          plan: { operation: { kind: "lookup" } },
          unresolved: [],
        },
      } as unknown as Parameters<typeof assembleSuggestions>[0]["remoteProposal"],
    });
    expect(result.some((c) => c.id === "no-match-note")).toBe(false);
  });
});

describe("assembleSuggestions early branches", () => {
  it("an empty query lists no grammar until Query syntax is on, only the notes it was given", () => {
    const note = noMatchRow("any row");
    expect(assembleSuggestions({ ...baseInput, query: "", startRows: [note] })).toEqual([note]);
    const result = assembleSuggestions({ ...baseInput, power: true, query: "   " });
    const ids = new Set(result.map((c) => c.id));
    for (const t of GRAMMAR_TEMPLATES) {
      expect(ids.has(t.id)).toBe(true);
    }
  });

  // PG1: a first-timer's empty palette must lead with what they can actually do
  // (find/path), then the highlight/traversal grammar templates, then the descriptor rows,
  // not grammar jargon first (the audited bug). #76: and no `seed` row, which was `find`
  // under a second name.
  it("leads the empty-query list with goal verbs (find, path), then highlight templates, then descriptor rows", () => {
    const result = assembleSuggestions({ ...baseInput, power: true, query: "" });
    expect(result.map((c) => c.id)).toEqual([
      "template-find",
      "template-path",
      "template-highlight-kind",
      "template-select-neighbors",
      "template-filter-properties",
      "template-edge-traversal",
      "template-descriptor-effect-all",
      "template-descriptor-effect-by-kind",
    ]);
  });

  it("bare `path` returns exactly the template-path row", () => {
    const result = assembleSuggestions({ ...baseInput, query: "path " });
    expect(result.map((c) => c.id)).toEqual(["template-path"]);
  });
});

// The depth-0 lookup a real connector entity row carries (the palette now reads it: #60
// widens it for one Enter and pins its entity), not an empty placeholder proposal.
const entityCandidate = (id: string, label = id): CommandCandidate => ({
  id: `wikidata-search:${id}`,
  label,
  hint: id,
  group: "Structural",
  confidence: 0.97,
  program: { sourceText: label, statements: [] },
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
            entity: { id, label },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
        `Bring ${label} into the Scene from Wikidata.`
      ),
    },
  ],
  diagnostics: [],
  chips: [{ kind: "query", label }],
  disabled: false,
});

// PG2: the `?` open-slot row is triple-only vocabulary; it must render only
// when the input already shows triple intent (`hasPropertyPhraseText ||
// hasCommittedPillBeforeCaret`), never for a plain entity search that merely
// happens to land in the triple-slot branch.
describe("PG2: `?` open-slot row gated on real triple intent", () => {
  it("bare search (no property phrase, no committed pill) has no open-slot row", () => {
    const result = assembleSuggestions({
      ...baseInput,
      query: "volcano",
      tripleSlot: { slot: "subject", draft: "volcano", span: [0, 7] },
      entitySuggestions: [entityCandidate("Q8072", "volcano")],
      hasPropertyPhraseText: false,
      hasCommittedPillBeforeCaret: false,
    });
    expect(result.some((c) => c.id.startsWith("triple-open-"))).toBe(false);
  });

  // Fix round 2 regression: the ORIGINAL PG2 landing hardcoded `hasCommittedPill:
  // false` above and never exercised the real derivation, so it never caught the
  // live bug — typing bare "volcano" DOES leave `tripleAttemptState.hasCommittedPill`
  // true, because `committedSegments` is computed caret-free (see
  // `useComposerParseState`) and "volcano" matching a known node KIND pills it
  // instantly, before anything else is typed. This test derives both signals from
  // the real `segment()`/`tripleAttemptState` machinery to pin the actual root
  // cause and its fix, not just the OR's own logic.
  it("PG2 (fix round 2): a bare word matching a known KIND auto-pills caret-free, but that alone must not read as triple intent", () => {
    const query = "volcano";
    const caret = query.length; // flush at the end: nothing typed after it yet
    const committedSegments = segment(query, undefined, new Set(["volcano"]));
    // Confirms the mechanism: the bare term itself is already a committed pill.
    expect(committedSegments).toContainEqual(
      expect.objectContaining({ kind: "pill", range: [0, query.length] })
    );
    const state = tripleAttemptState(query, caret, committedSegments, []);
    // The over-broad signal that leaked the row in the live app.
    expect(state.hasCommittedPill).toBe(true);
    // The fix: narrower, caret-relative signal stays false for this exact state.
    const hasCommittedPillBeforeCaret = computeHasCommittedPillBeforeCaret(committedSegments, caret);
    expect(hasCommittedPillBeforeCaret).toBe(false);

    const result = assembleSuggestions({
      ...baseInput,
      query,
      tripleSlot: { slot: "subject", draft: query, span: [0, query.length] },
      entitySuggestions: [entityCandidate("Q8072", "volcano")],
      hasPropertyPhraseText: false,
      hasCommittedPillBeforeCaret,
    });
    expect(result.some((c) => c.id.startsWith("triple-open-"))).toBe(false);
  });

  it("PG2 (fix round 2): a committed pill FOLLOWED by further input does count as triple intent", () => {
    const query = "volcano typ"; // "typ" typed after the committed "volcano" kind-pill
    const caret = query.length;
    const committedSegments = segment(query, undefined, new Set(["volcano"]));
    expect(computeHasCommittedPillBeforeCaret(committedSegments, caret)).toBe(true);
  });

  it("`volcano country <caret>` (object slot, property phrase already typed) still offers the open-slot row", () => {
    const query = "volcano country ";
    const result = assembleSuggestions({
      ...baseInput,
      query,
      tripleSlot: { slot: "object", draft: "", span: [query.length, query.length] },
      entitySuggestions: [],
      propertyPhrases: ["country"],
      hasPropertyPhraseText: true,
      hasCommittedPillBeforeCaret: false,
    });
    expect(result.some((c) => c.id === "triple-open-object")).toBe(true);
    // PG8: dropping the `!tripleSlot` conjunct must not flood a genuine mid-composition
    // state. It cannot, because this state is non-empty by construction, but that is the
    // property worth pinning, not the implementation detail that produces it.
    expect(result.some((c) => c.id === "no-match-note")).toBe(false);
  });

  // The predicate slot's other non-empty shape: a draft that DOES prefix a known phrase.
  // Same preservation question as the object slot above.
  it("PG8: a predicate draft that matches a property phrase keeps its rows, no teaching rows", () => {
    const query = "volcano coun";
    const result = assembleSuggestions({
      ...baseInput,
      query,
      tripleSlot: { slot: "predicate", draft: "coun", span: [8, 12] },
      entitySuggestions: [],
      propertyPhrases: ["country"],
      hasPropertyPhraseText: false,
      hasCommittedPillBeforeCaret: true,
    });
    expect(result.map((c) => c.id)).toEqual(["triple-property-country"]);
  });
});

describe("the default action for a committed entity ref (synthesised, not awaited)", () => {
  const attached = {
    knownKinds: [],
    knownEdgeTypes: [],
    entities: [],
    dataSources: [{ sourceId: "wd-1", sourceName: "Wikidata", connectorId: "wikidata" }],
    namedQueries: [],
    selectedNodeIds: [],
    selectedEdgeKeys: [],
  } as unknown as Parameters<typeof assembleSuggestions>[0]["queryContext"];

  // Q5 is the one id this session has seen a connector resolve; `planet` is not in here, so
  // `Mercury (planet)` is a `Label (Id)`-SHAPED string and nothing more.
  const resolved = new Map([["Q5", "human"]]);

  const leadRow = (query: string, extra: Partial<Parameters<typeof assembleSuggestions>[0]> = {}) =>
    assembleSuggestions({
      ...baseInput,
      queryContext: attached,
      propertyPhrases: ["place of birth", "country"],
      entityLabels: resolved,
      query,
      ...extra,
    })[0];

  it("leads the list while the proposal is still idle or resolving", () => {
    for (const status of ["idle", "resolving"] as const) {
      const row = leadRow("human (Q5) ", {
        remoteProposal: { status } as Parameters<typeof assembleSuggestions>[0]["remoteProposal"],
      });
      expect(row?.id).toBe("remote-proposal");
      expect(row?.label).toBe("Bring human into the Scene from Wikidata.");
      // Runnable: it carries the whole plan, not a placeholder.
      expect(row?.commands).toHaveLength(1);
      expect(row?.disabled).toBe(false);
    }
  });

  it("says nothing for text that is not a bare committed ref", () => {
    // A verb-led phrase and a triple in progress both resolve to something OTHER than a
    // depth-0 lookup, so synthesising one would be a guess about a different query.
    expect(leadRow("find human (Q5)")?.id).not.toBe("remote-proposal");
    expect(leadRow("human (Q5) place of birth ")?.id).not.toBe("remote-proposal");
    // A bare label with no id has nothing to build a plan from.
    expect(leadRow("human")?.id).not.toBe("remote-proposal");
  });

  it("says nothing for a parenthetical that is not a confirmed id", () => {
    // `Mercury (planet)` has the exact shape `splitEntityRef` recognises, so shape alone
    // would mint a runnable, default-selected row promising a lookup of QID `planet`, which
    // brings nothing back. Only an id this session actually resolved may be synthesised.
    expect(leadRow("Mercury (planet)")?.id).not.toBe("remote-proposal");
    // And it is the CONFIRMATION that is missing, not the shape: the same phrase with its id
    // in the resolved map does lead the list.
    expect(
      leadRow("Mercury (planet)", { entityLabels: new Map([["planet", "Mercury"]]) })?.id
    ).toBe("remote-proposal");
  });

  it("takes the label from the resolved id, not from the text the user is mid-edit on", () => {
    // Deleting a character inside a real pill leaves `huma (Q5)`. A text-derived label would
    // read "Bring huma into the Scene" until the real proposal resolved Q5 and overwrote it —
    // the cosmetic self-rewrite the shared `lookupExplanation` exists to prevent.
    const row = leadRow("huma (Q5)");
    expect(row?.id).toBe("remote-proposal");
    expect(row?.label).toBe("Bring human into the Scene from Wikidata.");
  });

  it("is RETAINED when the resolve errors, which is the row's longest-lived state", () => {
    // The failure is in re-confirming an id `entityLabels` already holds, so the row is still
    // exactly as runnable as it was. Withdrawing the one runnable row here would leave the
    // user with no default action for an unbounded time, under a banner already reporting the
    // network — and this state, unlike `resolving`, does not end on its own.
    const row = leadRow("human (Q5) ", {
      remoteProposal: { status: "error", message: "offline" } as Parameters<
        typeof assembleSuggestions
      >[0]["remoteProposal"],
    });
    expect(row?.id).toBe("remote-proposal");
    expect(row?.label).toBe("Bring human into the Scene from Wikidata.");
    expect(row?.commands).toHaveLength(1);
    expect(row?.disabled).toBe(false);
  });

  it("says nothing when no attached source can serve a lookup", () => {
    expect(
      leadRow("human (Q5) ", {
        queryContext: { ...attached, dataSources: [] } as Parameters<
          typeof assembleSuggestions
        >[0]["queryContext"],
      })?.id
    ).not.toBe("remote-proposal");
  });
});


// PG7: predicate rows in the "connect it to something" group rank by how well they fit
// the committed subject, not by the connector's registration order.
//
// These cases run against the REAL Wikidata vocabulary (not a hand-written fixture), so
// the connector's own tagging decisions are pinned here — including the ones that make the
// ranking a deliberate no-op.
describe("PG7: predicate suggestions ranked by subject affinity", () => {
  const propertyPhrases = WIKIDATA_PROPERTY_PHRASES;
  const propertyVocabulary = WIKIDATA_PROPERTY_VOCABULARY;
  /** The connector's own registration order, after alias dedup: the pre-PG7 baseline. */
  const REGISTRATION_ORDER = [
    "publication date",
    "place of birth",
    "director",
    "occupation",
    "country",
  ];

  /** A context carrying the scene's own node kinds, the ranker's fallback tier. */
  const kindsContext = (knownKinds: string[], entities: CommandEntity[] = []) =>
    ({ knownKinds, entities }) as unknown as Parameters<
      typeof assembleSuggestions
    >[0]["queryContext"];

  /** A committed subject pill with the caret in the (empty) predicate slot after it. */
  const predicateRowsAfter = (
    query: string,
    overrides: Partial<Parameters<typeof assembleSuggestions>[0]> = {}
  ) =>
    assembleSuggestions({
      ...baseInput,
      query,
      tripleSlot: { slot: "predicate", draft: "", span: [query.length, query.length] },
      propertyPhrases,
      propertyVocabulary,
      // A committed pill really is before the caret in this state.
      hasCommittedPillBeforeCaret: true,
      ...overrides,
    }).map((c) => c.label);

  // #76: untagged `country` (cross-kind) now sits above the rows tagged for ANOTHER kind.
  it("ranks the person properties first for a `human (Q5)` subject", () => {
    expect(predicateRowsAfter("human (Q5) ")).toEqual([
      "place of birth",
      "occupation",
      "country",
      "publication date",
      "director",
    ]);
  });

  // #76 (audit F17): the card's case. A mathematician pinned from search is not on screen
  // yet, so neither the scene nor the label knows its kind; the connector's description
  // ("English mathematician (1815–1852)") does.
  it("keeps director and publication date out of the top rows for a pinned person", () => {
    const rows = predicateRowsAfter("Ada Lovelace (Q7259) ", {
      entityDescriptions: new Map([["Q7259", "English mathematician (1815–1852)"]]),
    });
    expect(rows.slice(0, 3)).toEqual(["place of birth", "occupation", "country"]);
    expect(rows.slice(0, 3)).not.toContain("director");
    expect(rows.slice(0, 3)).not.toContain("publication date");
  });

  // Review I3's probe: a film actress used to get publication date and director first.
  it("keeps person rows first for a pinned film actress", () => {
    const rows = predicateRowsAfter("Marilyn Monroe (Q4616) ", {
      entityDescriptions: new Map([["Q4616", "American film actress (1926–1962)"]]),
    });
    expect(rows.slice(0, 2)).toEqual(["place of birth", "occupation"]);
  });

  it("ranks the creative-work properties first for a pinned film", () => {
    const rows = predicateRowsAfter("Blade Runner (Q184843) ", {
      entityDescriptions: new Map([["Q184843", "1982 film directed by Ridley Scott"]]),
    });
    expect(rows.slice(0, 2)).toEqual(["publication date", "director"]);
  });

  // Finding 4 / requirement 6: P17 `country` is genuinely cross-kind in Wikidata (places,
  // organizations, and works all carry it), so it ships UNTAGGED. The consequence, recorded
  // honestly rather than engineered away: the card's own volcano example gets no reorder,
  // because no property in this five-entry vocabulary is geo-specific. Registration order is
  // the correct answer for a general-purpose property; making the example green would take a
  // genuinely geo-only property (e.g. P625 coordinate location), not a stretched tag.
  // #76 update: no property is geo-SPECIFIC, but every property except `country` is tagged
  // for another kind (person, creative work). The three-tier order lifts the one that fits
  // any kind above those, which for a volcano is exactly the useful row.
  it("leads with the cross-kind `country` for the card's `volcano (Q8072)` example", () => {
    expect(predicateRowsAfter("volcano (Q8072) ")).toEqual([
      "country",
      "publication date",
      "place of birth",
      "director",
      "occupation",
    ]);
  });

  // Finding 3(a): a committed subject whose kind cannot be determined must fall THROUGH to
  // scene kinds, not suppress them. Before the fix, any non-empty subject text won the tier
  // outright and the scene-kinds tier was dead for every real named entity.
  it("falls through to scene kinds for a committed subject whose kind is unresolvable", () => {
    expect(
      predicateRowsAfter("Ada Lovelace (Q7259) ", { queryContext: kindsContext(["Film"]) })
    ).toEqual(["publication date", "director", "country", "place of birth", "occupation"]);
  });

  // Finding 3(b): when the committed subject is already a node in the Scene, the graph knows
  // its kind — a true signal, not a guess from label text. It outranks the scene-kinds tier.
  it("uses the scene node's own kind when the committed subject is already in the scene", () => {
    expect(
      predicateRowsAfter("Ada Lovelace (Q7259) ", {
        queryContext: kindsContext(
          ["Film"],
          [{ id: "demo-wikidata:Q7259", label: "Ada Lovelace", type: "human" }]
        ),
      })
    ).toEqual(["place of birth", "occupation", "country", "publication date", "director"]);
  });

  it("falls back to scene kinds when the subject side is empty (nothing before the pivot)", () => {
    const result = assembleSuggestions({
      ...baseInput,
      query: "director",
      queryContext: kindsContext(["Film"]),
      // span[0] === 0: nothing precedes the pivot, so there is no committed subject — and
      // therefore no committed pill before the caret either.
      tripleSlot: { slot: "predicate", draft: "", span: [0, 8] },
      propertyPhrases,
      propertyVocabulary,
      hasPropertyPhraseText: true,
      hasCommittedPillBeforeCaret: false,
    });
    expect(result.map((c) => c.label)).toEqual([
      "publication date",
      "director",
      "country",
      "place of birth",
      "occupation",
    ]);
  });

  it("falls back to registration order when neither the subject's kind nor any scene kind is known", () => {
    const result = assembleSuggestions({
      ...baseInput,
      query: "director",
      tripleSlot: { slot: "predicate", draft: "", span: [0, 8] },
      propertyPhrases,
      propertyVocabulary,
      hasPropertyPhraseText: true,
      hasCommittedPillBeforeCaret: false,
    });
    expect(result.map((c) => c.label)).toEqual(REGISTRATION_ORDER);
  });

  it("a connector with no `kinds` annotations anywhere behaves exactly as before", () => {
    const noKinds = propertyVocabulary.map(({ phrase, propertyId, label }) => ({
      phrase,
      propertyId,
      label,
    }));
    expect(predicateRowsAfter("human (Q5) ", { propertyVocabulary: noKinds })).toEqual(
      REGISTRATION_ORDER
    );
  });

  it("never changes which phrases are offered, only their order", () => {
    const ranked = predicateRowsAfter("human (Q5) ");
    expect(new Set(ranked)).toEqual(new Set(REGISTRATION_ORDER));
  });
});

// #60 one-Enter find: in the plain search state the connector's entity rows are swapped for
// rows that run the entity with its neighbors, or held while they still answer an older term;
// anywhere else they are left exactly as minted.
describe("one-Enter entity rows (#60)", () => {
  const adaRow: CommandCandidate = {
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
  };

  const queryContext = {
    knownKinds: [],
    knownEdgeTypes: [],
    entities: [],
    dataSources: [],
    namedQueries: [],
    selectedNodeIds: [],
    selectedEdgeKeys: [],
  } as unknown as Parameters<typeof assembleSuggestions>[0]["queryContext"];

  const entityRowIn = (rows: CommandCandidate[]) =>
    rows.find((row) => row.id === "wikidata-search:Q7259");

  const depthOf = (row: CommandCandidate | undefined) => {
    const command = row?.commands[0];
    return command?.family === "remote" && command.proposal.plan.operation.kind === "lookup"
      ? command.proposal.plan.operation.depth
      : undefined;
  };

  it("the plain search state lists the entity row as a one-Enter row reaching one hop out", () => {
    const row = entityRowIn(
      assembleSuggestions({
        ...baseInput,
        queryContext,
        query: "Ada Lovelace",
        canSearchEntities: true,
        entitySuggestions: [adaRow],
        entityEnterRuns: true,
      })
    );
    expect(isOneEnterRow(row)).toBe(true);
    expect(depthOf(row)).toBe(1);
  });

  it("the same row reaches the triple-slot list rewritten too", () => {
    // A bare word that self-pills as a known kind opens a subject slot while still being a
    // plain search, so the slot branch must hand on the rewritten rows as well.
    const row = entityRowIn(
      assembleSuggestions({
        ...baseInput,
        queryContext,
        query: "Ada Lovelace",
        canSearchEntities: true,
        entitySuggestions: [adaRow],
        tripleSlot: { slot: "subject", draft: "Ada Lovelace", span: [0, 12] },
        entityEnterRuns: true,
      })
    );
    expect(isOneEnterRow(row)).toBe(true);
  });

  it("outside the plain search state the row is passed through exactly as the connector minted it", () => {
    const row = entityRowIn(
      assembleSuggestions({
        ...baseInput,
        queryContext,
        query: "Ada Lovelace",
        canSearchEntities: true,
        entitySuggestions: [adaRow],
        entityEnterRuns: false,
      })
    );
    expect(row).toBe(adaRow);
    expect(depthOf(row)).toBe(0);
    // ...but pinnable, so Enter/Tab in grammar input pins the entity into the phrase.
    expect(entityPinOf(row)?.text).toBe("Ada Lovelace (Q7259)");
  });

  // Review I1: rows outlive a term change for the debounce plus the round trip. One Enter
  // must never run the previous term's top hit.
  it("rows that still answer an older term are held, not made runnable", () => {
    const row = entityRowIn(
      assembleSuggestions({
        ...baseInput,
        queryContext,
        query: "Ada Lovelace",
        canSearchEntities: true,
        entitySuggestions: [adaRow],
        entityEnterRuns: true,
        entitySuggestionsFresh: false,
      })
    );
    expect(isPendingEntityRow(row)).toBe(true);
    expect(isOneEnterRow(row)).toBe(false);
    expect(depthOf(row)).toBe(0);
  });
});
