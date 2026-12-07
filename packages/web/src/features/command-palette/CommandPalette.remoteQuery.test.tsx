// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The palette builds its remote-host candidates from `useSources()` (the project
// list) enriched with attach state, NOT from the attached store alone. A stable
// array identity mirrors TanStack Query and keeps the `queryContext` memo warm.
const sources = [
  {
    id: "wd-1",
    name: "Wikidata",
    connectorType: "wikidata",
    stats: { nodeCount: 0 },
  },
];
const ORIGINAL_SOURCES = [...sources];

const runQueryCommand = vi.fn(async () => {});
vi.mock("@/entities/query/command/runQueryCommand", () => ({
  runQueryCommand: (...args: unknown[]) => runQueryCommand(...(args as [])),
}));

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { connectorRegistry } from "@/entities/query/model/connector";
import type { ConnectorDefinition } from "@/entities/query/model/connector";
import type {
  RemoteOperation,
  RemoteQueryResult,
} from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

/** A Wikidata-shaped stub resolving only `Berlin`/`human`/`scientist`/`birthplace`, so the unresolved path is exercised by a term the connector genuinely cannot place. */
const ENTITIES: Record<string, { id: string; label: string }> = {
  "ada lovelace": { id: "Q7259", label: "Ada Lovelace" },
  berlin: { id: "Q64", label: "Berlin" },
  human: { id: "Q5", label: "human" },
  scientist: { id: "Q901", label: "scientist" },
};

/** The id-keyed lookup a `Label (Id)` ref re-confirms against, kept separate from `ENTITIES` so it doesn't also mint a bare-label entry that changes other tests' label searches. */
const ENTITIES_BY_ID: Record<string, { id: string; label: string }> = {
  Q20811: { id: "Q20811", label: "Ada" },
};

/** Asserts the EXACT term the connector was asked to search for: the caret's own term, not the whole-phrase legacy regression, which happens to also start with "human" so a rows-only check wouldn't catch it. */
const searchEntitiesSpy = vi.fn(async ({ query }: { query: string }) => {
  const term = query.trim().toLowerCase();
  if (term.startsWith("ada")) {
    return [
      {
        id: "wikidata-search:Q346047",
        label: "Ada",
        hint: "Q346047 · female given name",
        group: "Structural",
        confidence: 0.97,
        program: { sourceText: query, statements: [] },
        commands: [],
        diagnostics: [],
        chips: [{ kind: "query" as const, label: "Ada" }],
        disabled: false,
      },
      {
        id: "wikidata-search:Q20811",
        label: "Ada",
        hint: "Q20811 · genus of plants",
        group: "Structural",
        confidence: 0.96,
        program: { sourceText: query, statements: [] },
        commands: [],
        diagnostics: [],
        chips: [{ kind: "query" as const, label: "Ada" }],
        disabled: false,
      },
    ];
  }
  if (term.startsWith("berlin")) {
    return [
      {
        id: "wikidata-search:Q64",
        label: "Berlin",
        hint: "Q64 · capital of Germany",
        group: "Structural",
        confidence: 0.98,
        program: { sourceText: query, statements: [] },
        commands: [],
        diagnostics: [],
        chips: [{ kind: "query" as const, label: "Berlin" }],
        disabled: false,
      },
      {
        id: "wikidata-search:Q821244",
        label: "Berlin",
        hint: "Q821244 · disambiguation page",
        group: "Structural",
        confidence: 0.9,
        program: { sourceText: query, statements: [] },
        commands: [],
        diagnostics: [],
        chips: [{ kind: "query" as const, label: "Berlin" }],
        disabled: false,
      },
    ];
  }
  if (term.startsWith("human")) {
    return [
      {
        id: "wikidata-search:Q5",
        label: "human",
        hint: "Q5 · common name of Homo sapiens",
        group: "Structural",
        confidence: 0.95,
        program: { sourceText: query, statements: [] },
        commands: [],
        diagnostics: [],
        chips: [{ kind: "query" as const, label: "human" }],
        disabled: false,
      },
    ];
  }
  return [];
});

const stubWikidata = (): ConnectorDefinition =>
  ({
    id: "wikidata",
    label: "Wikidata",
    materialization: "client-fetch",
    defaultSceneEntry: "seedPrompt",
    capabilities: new Set(["load", "seed", "path", "search"]),
    ownsNode: () => true,
    supportsRemoteOperation: (operation: RemoteOperation["kind"]) =>
      operation === "lookup" || operation === "path" || operation === "match",
    executeRemoteQuery: async () => ({}) as RemoteQueryResult,
    resolveEntities: async ({ query }: { query: string }) => {
      const term = query.trim();
      // The id-probe path re-confirms a pinned `Label (Id)` ref by querying the bare id and requiring an exact `hit.id` match, so an id lookup must answer here too.
      const byId = Object.values(ENTITIES_BY_ID).find((entity) => entity.id === term);
      if (byId) return [byId];
      const hit = ENTITIES[term.toLowerCase()];
      return hit ? [hit] : [];
    },
    // The disambiguation ROWS: deliberately returns two entities sharing the label "Ada", the case a label-rewrite cannot separate but an id-pin can.
    searchEntities: (...args: Parameters<typeof searchEntitiesSpy>) =>
      searchEntitiesSpy(...args),
    resolveMatchTerms: async ({
      type,
      filters,
    }: {
      type: string;
      filters: ReadonlyArray<{ field: string; value: string }>;
    }) => {
      const resolvedType = ENTITIES[type.trim().toLowerCase()];
      const predicates = [];
      const unresolved = [];
      if (!resolvedType) unresolved.push({ role: "type" as const, text: type });
      for (const filter of filters) {
        const value = ENTITIES[filter.value.trim().toLowerCase()];
        if (filter.field.toLowerCase() !== "birthplace" || !value) {
          unresolved.push({ role: "entity" as const, text: filter.value });
          continue;
        }
        predicates.push({
          kind: "entity" as const,
          property: { id: "P19", label: "place of birth" },
          value,
        });
      }
      return { ...(resolvedType ? { type: resolvedType } : {}), predicates, unresolved };
    },
  }) as unknown as ConnectorDefinition;

const runButton = () =>
  screen.getByRole("button", { name: "Run" }) as HTMLButtonElement;

const renderPalette = (query: string) =>
  render(
    <CommandPaletteContent sourceId="wd-1" query={query} setQuery={vi.fn()} />
  );

/** Drives `useComposerState`'s `caret` without touching the textarea's text, standing in for a real click/arrow-key move via the composer's `onSelect` wiring. */
const placeCaret = (textarea: HTMLTextAreaElement, pos: number) => {
  textarea.setSelectionRange(pos, pos);
  fireEvent.select(textarea);
};

// These tests pin two failures that shipped despite a green suite: a resolved proposal that rendered nowhere until Enter, and a list answering "No matches" over the top of it.
describe("CommandPalette remote query authoring", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
    runQueryCommand.mockClear();
    searchEntitiesSpy.mockClear();
  });
  afterEach(cleanup);

  it("shows the resolved plan while typing, without an explicit review step", async () => {
    renderPalette("find Ada Lovelace");

    const card = await screen.findByLabelText("Remote query review");
    // The resolved id is the point: the user never typed Q7259, so this card is
    // the only place they can confirm the label bound to the right entity.
    expect(card.textContent).toContain("Ada Lovelace");
    expect(card.textContent).toContain("Q7259");
    expect(card.textContent).toContain("find Ada Lovelace");
    expect(runButton().disabled).toBe(false);
  });

  // A bare resolved entity ref has no verb of its own, so it used to dead-end with no runnable row; the fix synthesizes the same depth-0 lookup a `find <ref>` phrase would.
  it("CK1: a bare resolved entity ref (no verb, no property phrase) synthesizes a runnable depth-0 lookup proposal", async () => {
    renderPalette("Ada (Q20811)");

    const card = await screen.findByLabelText("Remote query review");
    expect(card.textContent).toContain("Ada");
    expect(card.textContent).toContain("Q20811");
    // Same explanation copy a `find Ada (Q20811)` phrase would produce,
    // this synthesizes through the SAME `parseRemoteQuery` LOOKUP_RE arm,
    // never a hand-rolled proposal.
    expect(card.textContent).toContain("Bring Ada into the Scene");
    expect(runButton().disabled).toBe(false);

    fireEvent.click(runButton());
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
  });

  // The input's own "add an action to run" hint must never show while a Run card is already on screen advertising exactly that.
  it("CK5: hides the stale 'add an action to run' hint once a Run card is visible", async () => {
    renderPalette("Ada (Q20811)");
    await screen.findByLabelText("Remote query review");
    expect(screen.queryByText(/add an action to run/i)).toBeNull();
  });

  // The footer must not advertise "Tab Autocomplete" for a plain entity-search pick outside a triple slot when Tab there would only discard the resolved id. These stub rows carry no lookup, so they are not one-Enter rows (#60); a real row, which Tab now PINS, does advertise it (CommandPalette.oneEnter.test.tsx).
  // Matched on the `Tab` key cap: the "Autocomplete" caption is a bare text node beside it, so a text query for it could never match and the assertion used to pass vacuously.
  it("CK5: hides the 'Tab Autocomplete' footer hint in plain entity-search state", async () => {
    renderPalette("Ada");
    await waitFor(() => expect(searchEntitiesSpy).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelectorAll("[cmdk-item]").length).toBeGreaterThan(0));
    expect(
      Array.from(document.querySelectorAll("kbd")).some((kbd) => kbd.textContent === "Tab")
    ).toBe(false);
  });

  it("resolves every term of a filtered match, showing the property it bound to", async () => {
    renderPalette("find human where birthplace:Berlin");

    const card = await screen.findByLabelText("Remote query review");
    expect(card.textContent).toContain("Q5"); // human
    expect(card.textContent).toContain("place of birth");
    expect(card.textContent).toContain("P19"); // the filter dictionary's property
    expect(card.textContent).toContain("Q64"); // Berlin, the city
    expect(runButton().disabled).toBe(false);
  });

  it("never answers 'No matches' to a phrase that parsed", async () => {
    // The regression: `find` was peeled off and the remainder entity-searched, so
    // the list rendered `No matches for 'human where birthplace:Berlin'` while a
    // perfectly good plan sat resolved and invisible.
    renderPalette("find human where birthplace:Berlin");

    await screen.findByLabelText("Remote query review");
    expect(screen.queryByText(/No matches for/)).toBeNull();
  });

  it("blocks Run on an unresolved term and names the term to fix", async () => {
    renderPalette("find human where birthplace:Atlantis");

    const card = await screen.findByLabelText("Remote query review");
    expect(card.textContent).toContain("Atlantis");
    await waitFor(() => expect(runButton().disabled).toBe(true));
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("resolves a host from the ATTACHED source when the project list is empty", async () => {
    // Root cause of "nothing parses": grammar hosts came from the auth-gated `useSources()`, permanently `[]` in the session-less static demo, so no host/proposal ever formed.
    sources.length = 0;
    try {
      renderPalette("find Ada Lovelace");
      const card = await screen.findByLabelText("Remote query review");
      expect(card.textContent).toContain("Q7259");
      expect(card.textContent).toContain("Wikidata"); // the attached binding's name
      expect(runButton().disabled).toBe(false);
    } finally {
      sources.push(...ORIGINAL_SOURCES);
    }
  });

  it("dispatches once per Run click, not once per bubbling handler", async () => {
    // The card lives inside a cmdk item whose `onSelect` also runs the proposal,
    // so an un-stopped click ran the query TWICE.
    renderPalette("find Ada Lovelace");
    await screen.findByLabelText("Remote query review");

    runButton().click();

    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
  });

  it("picking an entity refines the phrase to that id — it does not run", async () => {
    // The list is disambiguation, not N rival queries. Selecting a row used to
    // execute its own depth-0 lookup; it must pin the id into the phrase instead,
    // so the proposal re-resolves and Enter runs THAT.
    const setQuery = vi.fn();
    render(<CommandPaletteContent sourceId="wd-1" query="find ada" setQuery={setQuery} />);
    // Caret at the end (in "ada"), `entityTermAtCaret` now drives both the
    // search term AND the replacement span, and the composer's caret defaults
    // to 0 (before the verb) until something moves it.
    placeCaret(screen.getByLabelText("Query composer") as HTMLTextAreaElement, "find ada".length);

    const row = await screen.findByText(/genus of plants/);
    row.closest("[cmdk-item]")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await waitFor(() => expect(setQuery).toHaveBeenCalled());
    // The `Label (Id)` form, not the bare id: "Ada" names both the given name and the plant genus, so a label rewrite could silently resolve to the wrong one.
    // The TRAILING SPACE matters: it promotes the ref from "a word being typed" into a committed pill, which is what makes Backspace delete it as one unit.
    expect(setQuery).toHaveBeenCalledWith("find Ada (Q20811) ");
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("Backspace deletes a picked ref pill whole instead of eroding it (2026-07-16 live bug)", async () => {
    // Root cause: the caret-aware deletion check let a promote-on-space demotion strip the pill and fall through to native single-char erosion; fix reads a caret-free `committedSegments` view instead.
    // `@testing-library/user-event` isn't a dependency here, so native character deletion (which jsdom's `fireEvent.keyDown` doesn't perform) is simulated by hand via `fireEvent.change` to reproduce the exact two-Backspace repro.
    const setQuery = vi.fn();
    render(<CommandPaletteContent sourceId="wd-1" query="find ada" setQuery={setQuery} />);
    // Caret at the end (in "ada") before the pick, see the note on the prior
    // test: `entityTermAtCaret` needs the caret past the verb to find "ada".
    placeCaret(screen.getByLabelText("Query composer") as HTMLTextAreaElement, "find ada".length);

    const row = await screen.findByText(/genus of plants/);
    row.closest("[cmdk-item]")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitFor(() => expect(setQuery).toHaveBeenCalledWith("find Ada (Q20811) "));

    const textarea = screen.getByLabelText("Query composer") as HTMLTextAreaElement;
    expect(textarea.value).toBe("find Ada (Q20811) ");
    const afterPick = textarea.value;

    // Backspace #1: caret right after the trailing space. `wordDraft` is "" so `deletePillBefore` is asked, but the pill's range ends one character before the caret (excludes the trailing space), so it correctly declines and does not preventDefault.
    const notIntercepted = fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(notIntercepted).toBe(true);
    // Stand in for the native deletion a real browser would have performed:
    // remove the trailing space, caret lands right after the closing paren.
    const withoutTrailingSpace = afterPick.slice(0, -1);
    fireEvent.change(textarea, {
      target: { value: withoutTrailingSpace, selectionStart: withoutTrailingSpace.length },
    });
    expect(textarea.value).toBe("find Ada (Q20811)");

    // Backspace #2: caret now abuts the pill's end exactly, so its range DOES end at the caret; `deletePillBefore` must remove the whole pill in one shot and call `preventDefault`.
    const intercepted = fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(intercepted).toBe(false);

    await waitFor(() => expect(setQuery).toHaveBeenLastCalledWith("find "));
    expect(setQuery).not.toHaveBeenCalledWith("find Ada (Q20811"); // the erosion
  });

  it("only vacuums the whole pill when the caret abuts it — ordinary text after a pill edits normally", async () => {
    // Inverse guard: a Backspace mid-word in ordinary text following a pill must never reach for whole-pill deletion; `deletePillBefore` is only called when the caret is at a word boundary.
    const setQuery = vi.fn();
    render(<CommandPaletteContent sourceId="wd-1" query="find ada" setQuery={setQuery} />);
    // Caret at the end (in "ada") before the pick, see the note on the first
    // pick test: `entityTermAtCaret` needs the caret past the verb to find "ada".
    placeCaret(screen.getByLabelText("Query composer") as HTMLTextAreaElement, "find ada".length);

    const row = await screen.findByText(/genus of plants/);
    row.closest("[cmdk-item]")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitFor(() => expect(setQuery).toHaveBeenCalledWith("find Ada (Q20811) "));

    const textarea = screen.getByLabelText("Query composer") as HTMLTextAreaElement;
    // Simulate typing "more" right after the pick; the caret ends up mid-word
    // inside ordinary text, not abutting the pill.
    const withMore = "find Ada (Q20811) more";
    fireEvent.change(textarea, {
      target: { value: withMore, selectionStart: withMore.length },
    });

    const notIntercepted = fireEvent.keyDown(textarea, { key: "Backspace" });
    expect(notIntercepted).toBe(true); // wordDraft "more", deletePillBefore never runs
    const withMor = "find Ada (Q20811) mor";
    fireEvent.change(textarea, {
      target: { value: withMor, selectionStart: withMor.length },
    });

    expect(textarea.value).toBe("find Ada (Q20811) mor");
    expect(textarea.value).toContain("Ada (Q20811)"); // the pill text is untouched
  });

  it("replaces only the caret's term, not the whole phrase (Problem 1 fix)", async () => {
    // Before this fix, picking a row for "berlin" stomped the ENTIRE phrase down to `find <label> `; `entityTermAtCaret` narrows both search and replacement to the exact term under the caret.
    const setQuery = vi.fn();
    const query = "find human where birthplace:berlin";
    render(<CommandPaletteContent sourceId="wd-1" query={query} setQuery={setQuery} />);
    // Caret at the end, inside/abutting "berlin".
    placeCaret(screen.getByLabelText("Query composer") as HTMLTextAreaElement, query.length);

    const row = await screen.findByText(/Q821244/);
    row.closest("[cmdk-item]")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    // This term is also the end of the whole query, so the trailing space still applies, same as a plain `find ada` lookup pick, to promote the ref into a pill.
    await waitFor(() =>
      expect(setQuery).toHaveBeenCalledWith("find human where birthplace:Berlin (Q821244) ")
    );
    // The old whole-query stomp this fixes.
    expect(setQuery).not.toHaveBeenCalledWith("find Berlin (Q821244) ");
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("disambiguates the match TYPE without touching the where clause (Problem 2)", async () => {
    const setQuery = vi.fn();
    const query = "find human where birthplace:berlin";
    render(<CommandPaletteContent sourceId="wd-1" query={query} setQuery={setQuery} />);
    // Caret inside "human" (the type token), not at the end.
    placeCaret(screen.getByLabelText("Query composer") as HTMLTextAreaElement, "find hum".length);

    // "human" is also a prefix of the fallback whole-phrase term, so wait for the id-bearing row specifically; its presence proves the search was scoped to "human" alone.
    const row = await screen.findByText(/Q5 ·/);
    row.closest("[cmdk-item]")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    // Mid-query: no trailing space needed; the `where` clause that follows
    // already separates the ref from the rest of the phrase.
    await waitFor(() =>
      expect(setQuery).toHaveBeenCalledWith("find human (Q5) where birthplace:berlin")
    );
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("scopes the entity-search term to the caret's term, not the whole query", async () => {
    // Direct pin on the search-term computation: with the caret in "human", the connector must be asked for "human" alone, not the legacy whole-phrase term (which also starts with "human" and would slip past a rows-only assertion).
    const query = "find human where birthplace:berlin";
    render(<CommandPaletteContent sourceId="wd-1" query={query} setQuery={vi.fn()} />);
    placeCaret(screen.getByLabelText("Query composer") as HTMLTextAreaElement, "find hum".length);

    await waitFor(() =>
      expect(searchEntitiesSpy).toHaveBeenCalledWith(
        expect.objectContaining({ query: "human" })
      )
    );
    expect(searchEntitiesSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ query: "human where birthplace:berlin" })
    );
  });

  it("runs the reviewed proposal itself, not a command the UI rebuilt", async () => {
    renderPalette("find Ada Lovelace");

    await screen.findByLabelText("Remote query review");
    runButton().click();

    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    const [command] = runQueryCommand.mock.calls[0] as unknown as [
      { family: string; proposal: { plan: { operation: RemoteOperation } } },
    ];
    expect(command.family).toBe("remote");
    expect(command.proposal.plan.operation).toMatchObject({
      kind: "lookup",
      entity: { id: "Q7259" },
      depth: 0,
    });
  });
});
