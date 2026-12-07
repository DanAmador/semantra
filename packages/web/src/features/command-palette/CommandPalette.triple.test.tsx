// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runQueryCommand = vi.fn(async () => {});
vi.mock("@/entities/query/command/runQueryCommand", () => ({
  runQueryCommand: (...args: unknown[]) => runQueryCommand(...(args as [])),
}));

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import { connectorRegistry } from "@/entities/query/model/connector";
import type {
  ConnectorDefinition,
  TripleResolution,
  TripleSlot,
} from "@/entities/query/model/connector";
import type {
  RemoteOperation,
  RemoteQueryResult,
  ResolvedEntity,
  UnresolvedTerm,
} from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

// A tiny Wikidata-flavored triple vocabulary: one property phrase, two known entities where "human" reads as a TYPE and "Berlin" as an ENTITY (mirrors the structural type-first rule, hand-rolled for this test).
const PROPERTY_PHRASES = ["place of birth"];
const ENTITIES: Record<string, ResolvedEntity> = {
  human: { id: "Q5", label: "human" },
  berlin: { id: "Q64", label: "Berlin" },
};

/** A spy so tests can assert on the EXACT term the connector was asked to search. */
const searchEntitiesSpy = vi.fn(async ({ query }: { query: string }) => {
  const term = query.trim().toLowerCase();
  if (term.startsWith("human") || term.startsWith("huma")) {
    return [
      {
        id: "wikidata-search:Q5",
        label: "human",
        hint: "Q5 · common name of Homo sapiens",
        group: "Structural" as const,
        confidence: 0.95,
        program: { sourceText: query, statements: [] },
        commands: [],
        diagnostics: [],
        chips: [{ kind: "query" as const, label: "human" }],
        disabled: false,
      },
    ];
  }
  if (term.startsWith("berlin") || term.startsWith("berl")) {
    return [
      {
        id: "wikidata-search:Q64",
        label: "Berlin",
        hint: "Q64 · capital of Germany",
        group: "Structural" as const,
        confidence: 0.98,
        program: { sourceText: query, statements: [] },
        commands: [],
        diagnostics: [],
        chips: [{ kind: "query" as const, label: "Berlin" }],
        disabled: false,
      },
    ];
  }
  if (term.startsWith("volcano")) {
    return [
      {
        id: "wikidata-search:Q8072",
        label: "volcano",
        hint: "Q8072 · rupture in the crust of a planetary-mass object",
        group: "Structural" as const,
        confidence: 0.96,
        program: { sourceText: query, statements: [] },
        commands: [],
        diagnostics: [],
        chips: [{ kind: "query" as const, label: "volcano" }],
        disabled: false,
      },
    ];
  }
  if (term.startsWith("ada") || term.startsWith("love")) {
    return [
      {
        id: "wikidata-search:Q7259",
        label: "Ada Lovelace",
        hint: "Q7259 · mathematician",
        group: "Structural" as const,
        confidence: 0.97,
        program: { sourceText: query, statements: [] },
        commands: [],
        diagnostics: [],
        chips: [{ kind: "query" as const, label: "Ada Lovelace" }],
        disabled: false,
      },
    ];
  }
  return [];
});

/** `raw` is the text on one side of the pivot: `?`/empty → any; else a known label,
 *  optionally already carrying a `Label (Id)` ref (as a committed pill would). */
const parseTripleSlotText = (raw: string): TripleSlot | undefined => {
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed === "?") return { kind: "any" };
  const ref = trimmed.match(/^(.*)\s+\(([^()]+)\)$/);
  const label = (ref ? ref[1] : trimmed)!.trim();
  const known = ENTITIES[label.toLowerCase()];
  if (!known) return undefined;
  const entity = ref ? { ...known, id: ref[2]! } : known;
  return { kind: label.toLowerCase() === "human" ? "type" : "entity", entity };
};

const resolveTripleTermsMock = async ({ text }: { text: string }): Promise<TripleResolution> => {
  const idx = text.toLowerCase().indexOf("place of birth");
  if (idx === -1) return { unresolved: [] };
  const subjectText = text.slice(0, idx).trim();
  const objectText = text.slice(idx + "place of birth".length).trim();
  const subject = parseTripleSlotText(subjectText);
  const object = parseTripleSlotText(objectText);
  const openSlot: "subject" | "object" | undefined =
    subject?.kind === "any" || subject?.kind === "type"
      ? "subject"
      : object?.kind === "any"
        ? "object"
        : undefined;
  const unresolved: UnresolvedTerm[] = [];
  if (subjectText && !subject) unresolved.push({ role: "type", text: subjectText });
  if (objectText && !object) unresolved.push({ role: "entity", text: objectText });
  return {
    ...(subject ? { subject } : {}),
    property: { id: "P19", label: "place of birth" },
    ...(object ? { object } : {}),
    ...(openSlot ? { openSlot } : {}),
    unresolved,
  };
};

const stubWikidata = (): ConnectorDefinition =>
  ({
    id: "wikidata",
    label: "Wikidata",
    materialization: "client-fetch",
    defaultSceneEntry: "seedPrompt",
    capabilities: new Set(["load", "seed", "path", "search"]),
    propertyPhrases: PROPERTY_PHRASES,
    ownsNode: () => true,
    supportsRemoteOperation: (operation: RemoteOperation["kind"]) =>
      operation === "lookup" || operation === "expand" || operation === "match",
    executeRemoteQuery: async () => ({}) as RemoteQueryResult,
    resolveEntities: async ({ query }: { query: string }) => {
      const hit = ENTITIES[query.trim().toLowerCase()];
      return hit ? [hit] : [];
    },
    searchEntities: (...args: Parameters<typeof searchEntitiesSpy>) => searchEntitiesSpy(...args),
    resolveTripleTerms: resolveTripleTermsMock,
  }) as unknown as ConnectorDefinition;

const runButton = () => screen.queryByRole("button", { name: "Run" }) as HTMLButtonElement | null;

/** A stateful wrapper mirroring the real store-backed query/setQuery, needed because these tests drive a multi-step session where each pick must feed back into `query`. */
const Harness = ({ initialQuery = "" }: { initialQuery?: string }) => {
  const [query, setQuery] = useState(initialQuery);
  return (
    <CommandPaletteContent sourceId="wd-1" query={query} setQuery={setQuery} />
  );
};

/** Mirrors `CommandPalette.remoteQuery.test.tsx`'s `placeCaret` helper. */
const placeCaret = (textarea: HTMLTextAreaElement, pos: number) => {
  textarea.setSelectionRange(pos, pos);
  fireEvent.select(textarea);
};

const textarea = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;

/** A candidate's hint text can render twice (its own row plus the footer preview), so this scopes to elements actually inside a `[cmdk-item]` row. */
const clickRowWithText = async (matcher: RegExp | string) => {
  const matches = await screen.findAllByText(matcher);
  const row = matches.map((el) => el.closest("[cmdk-item]")).find((el): el is Element => el !== null);
  if (!row) throw new Error(`No [cmdk-item] row found for ${String(matcher)}`);
  row.dispatchEvent(new MouseEvent("click", { bubbles: true }));
};

describe("CommandPalette — verb-less triple slot-aware dropdown (F2-3)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
    runQueryCommand.mockClear();
    searchEntitiesSpy.mockClear();
  });
  afterEach(() => {
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
  });

  // PG2 (fix round 2): live-app repro. "volcano" is both a plain bare search
  // term AND (in this test, mirroring the real scene) a known node KIND, which
  // makes `composerSegments`'s caret-free `committedSegments` pill it instantly
  // — before the user has typed anything else. That flips the over-broad
  // `tripleAttemptState.hasCommittedPill` true for a plain entity search, which
  // is exactly what leaked the `?` open-slot row into the real running app.
  it("PG2 (fix round 2): a bare search term that happens to be a known KIND does not show the `?` open-slot row", async () => {
    useOntologySchemaStore.setState({ nodeTags: new Set(["volcano"]) });
    render(<Harness initialQuery="volcano" />);
    placeCaret(textarea(), "volcano".length);

    // Hint text can render twice (its own row plus the footer preview).
    await screen.findAllByText(/Q8072 ·/);
    expect(screen.queryByText(/leave open/i)).toBeNull();
  });

  it("a fresh, BLANK-START subject pick REPLACES the draft — it does not append (review blocking defect)", async () => {
    // From an empty palette, picking `human (Q5)` must REPLACE the draft, not append; `tripleSlot` is null here so the commit path must consult `tripleSlotAtCaret` directly.
    const setQuery = vi.fn();
    const Blank = () => {
      const [q, setQ] = useState("human");
      return (
        <CommandPaletteContent
          sourceId="wd-1"
          query={q}
          setQuery={(next) => {
            setQuery(next);
            setQ(next);
          }}
        />
      );
    };
    render(<Blank />);
    placeCaret(textarea(), "human".length);

    // The generic entity-search list is in charge (gate stays conservative),
    // so the Q5 row is offered for the draft "human".
    await clickRowWithText(/Q5 ·/);

    await waitFor(() => expect(textarea().value).toBe("human (Q5) "));
    expect(setQuery).toHaveBeenCalledWith("human (Q5) ");
    expect(setQuery).not.toHaveBeenCalledWith("human human (Q5) ");
    expect(setQuery).not.toHaveBeenCalledWith("human human (Q5)");
  });

  it("a fresh, BLANK-START MULTI-WORD entity pick replaces the WHOLE phrase — no mid-phrase corruption (re-review regression)", async () => {
    // Bare entity-search state: the replace target is the WHOLE trimmed query, not the caret's single word; the over-broad first fix used a single-word fallback that corrupted the pick into a duplicated phrase.
    const setQuery = vi.fn();
    const Blank = () => {
      const [q, setQ] = useState("Ada Lovelace");
      return (
        <CommandPaletteContent
          sourceId="wd-1"
          query={q}
          setQuery={(next) => {
            setQuery(next);
            setQ(next);
          }}
        />
      );
    };
    render(<Blank />);
    placeCaret(textarea(), "Ada Lovelace".length);

    await clickRowWithText(/Q7259 ·/);

    await waitFor(() => expect(textarea().value).toBe("Ada Lovelace (Q7259) "));
    expect(setQuery).toHaveBeenCalledWith("Ada Lovelace (Q7259) ");
    expect(setQuery).not.toHaveBeenCalledWith("Ada Ada Lovelace (Q7259) ");
    expect(setQuery).not.toHaveBeenCalledWith("Ada Ada Lovelace (Q7259)");
  });

  it("scopes the subject-slot entity search to the DRAFT WORD, not the whole subject phrase", async () => {
    // A property phrase is present (activates triple mode) and the caret sits
    // in the subject, at the end of a two-word name; draft ("Lovelace") and
    // whole-phrase ("Ada Lovelace") diverge, so this pins the exact fix.
    const query = "Ada Lovelace place of birth Berlin";
    render(<Harness initialQuery={query} />);
    placeCaret(textarea(), "Ada Lovelace".length);

    await waitFor(() =>
      expect(searchEntitiesSpy).toHaveBeenCalledWith(expect.objectContaining({ query: "Lovelace" }))
    );
    expect(searchEntitiesSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ query: "Ada Lovelace" })
    );
  });

  it("builds a full triple purely by picking slot suggestions, and the card resolves with Run enabled", async () => {
    // Starts from the subject already committed to isolate the predicate+object slot suggestions and their commits, chained into the resolved card.
    render(<Harness initialQuery="human (Q5) " />);
    placeCaret(textarea(), "human (Q5) ".length);

    // PREDICATE: no draft typed yet; the property-phrase dropdown is offered (committed-pill fallback: one non-property pill exists -> predicate).
    await clickRowWithText('Connect by "place of birth"');
    await waitFor(() => expect(textarea().value).toBe("human (Q5) place of birth "));

    // OBJECT: type a draft; entity suggestions again, scoped to "berl".
    fireEvent.change(textarea(), {
      target: {
        value: "human (Q5) place of birth berl",
        selectionStart: "human (Q5) place of birth berl".length,
      },
    });
    await waitFor(() =>
      expect(searchEntitiesSpy).toHaveBeenCalledWith(expect.objectContaining({ query: "berl" }))
    );
    await clickRowWithText(/Q64 ·/);
    await waitFor(() =>
      expect(textarea().value).toBe("human (Q5) place of birth Berlin (Q64) ")
    );

    // Polled, not a one-shot assert: the card renders a stale resolve for the previous keystroke the instant the object pick lands, and the 200ms debounce needs to catch up.
    await waitFor(() => {
      const card = screen.getByLabelText("Remote query review");
      expect(card.textContent).toContain("Q5");
      expect(card.textContent).toContain("P19");
      expect(card.textContent).toContain("Q64");
    });
    await waitFor(() => expect(runButton()?.disabled).toBe(false));
  });

  // Object-slot predicate leak backstop: once a property is committed, no `triple-property-*` row may render alongside the object candidates/proposal card.
  it("CK4: no predicate rows render once the triple is complete (object slot, property already committed)", async () => {
    render(<Harness initialQuery="human (Q5) place of birth Berlin (Q64) " />);
    placeCaret(textarea(), "human (Q5) place of birth Berlin (Q64) ".length);

    await waitFor(() => screen.getByLabelText("Remote query review"));
    // Asserted on the rows' ids, not their copy: a text assertion here would go quietly
    // vacuous the next time the row's wording changes (PG6 changed it once already).
    expect(document.querySelectorAll('[cmdk-item][data-value^="triple-property-"]')).toHaveLength(0);
  });

  it("picking the `?` open-slot candidate commits an open pill and advances the caret", async () => {
    render(<Harness initialQuery="human (Q5) place of birth " />);
    placeCaret(textarea(), "human (Q5) place of birth ".length);

    await clickRowWithText(/Leave this slot open/);
    await waitFor(() => expect(textarea().value).toBe("human (Q5) place of birth ? "));
  });

  it("does not corrupt a bare, no-signal verb-less phrase — the generic list stays in charge until a triple signal appears", async () => {
    // No property phrase present, no pill committed yet: `hasPropertyPhraseText`
    // and `hasCommittedPill` are both false, so `tripleSlot` must stay null and
    // the dropdown must NOT show the triple-only `?` open-slot row.
    render(<Harness initialQuery="Ada" />);
    placeCaret(textarea(), "Ada".length);

    await waitFor(() =>
      expect(searchEntitiesSpy).toHaveBeenCalledWith(expect.objectContaining({ query: "Ada" }))
    );
    expect(screen.queryByText(/leave open/i)).toBeNull();
  });

  it("a `find` phrase (verb-led) still shows normal suggestions — no triple leakage", async () => {
    render(<Harness initialQuery="find human" />);

    // The plain entity-search row renders as usual.
    await screen.findByText(/Q5 ·/);
    // No property-phrase row leaked into a verb-led phrase. Matched on row id rather than
    // copy, for the same reason as CK4 above.
    expect(document.querySelectorAll('[cmdk-item][data-value^="triple-property-"]')).toHaveLength(0);
    expect(screen.queryByText(/leave open/i)).toBeNull();
  });

  it("Backspace at a committed property pill's trailing-space boundary reaches the SAME deletePillBefore() mechanism as an entity-ref pill", async () => {
    // `deletePillBefore` is category-agnostic (reads `range`, not `category`), so the Backspace gate declines at the trailing-space boundary the same way for a property pill as for an entity ref.
    // Known limitation: a property phrase ends in a letter, not `)`, so `wordAt` never reports an empty draft once the trailing space is gone; a second Backspace eats the phrase's last letter instead of the whole pill.
    const built = "human (Q5) place of birth ";
    render(<Harness initialQuery={built} />);
    const ta = textarea();
    placeCaret(ta, built.length);

    const notIntercepted = fireEvent.keyDown(ta, { key: "Backspace" });
    expect(notIntercepted).toBe(true);
  });
});
