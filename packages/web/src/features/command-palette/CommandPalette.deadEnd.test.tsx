// @vitest-environment jsdom
// PG8: a plausible multi-word search must never dead-end on a message that blames the
// user for typing too little. Live repro: in the bootstrapped demo "volcano" is a known
// node KIND, so `composerSegments` pills it instantly (caret-free) and the second word
// lands in the verb-less triple grammar's PREDICATE slot. That slot deliberately runs no
// entity search (its rows come from the connector's property vocabulary), so the derived
// `entitySearchTerm` is "" — and the palette's empty state read that derived term rather
// than what the user typed, announcing "Type at least 3 characters…" after sixteen.
//
// Full-mount rather than unit level on purpose: the defect only exists in the composition
// (kind self-pilling -> triple slot -> empty search term -> empty list), so a unit test of
// any one link could not have caught it.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import type { CommandCandidate } from "@/entities/query/command/text";
import { connectorRegistry } from "@/entities/query/model/connector";
import type { ConnectorDefinition } from "@/entities/query/model/connector";
import type { RemoteOperation, RemoteQueryResult } from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useViewportControlsStore } from "@/shared/store/viewportControlsStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

/** Two real Wikidata phrases; "country" is the one the acceptance case composes with. */
const PROPERTY_PHRASES = ["place of birth", "country"];

/** Returns nothing for every term: this suite is about what the palette does when the
 *  connector has no answer, and about states where it is never even asked. Individual
 *  tests override the implementation (reject / never settle); `beforeEach` resets it. */
const searchEntitiesSpy = vi.fn(async (): Promise<CommandCandidate[]> => []);

/** A promise whose settlement the test controls, so the in-flight window is a state the
 *  test can stand still in rather than a race it has to guess the width of. */
const deferredSearch = () => {
  let settle!: (results: CommandCandidate[]) => void;
  const promise = new Promise<CommandCandidate[]>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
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
    supportsRemoteOperation: (operation: RemoteOperation["kind"]) => operation === "lookup",
    executeRemoteQuery: async () => ({}) as RemoteQueryResult,
    resolveEntities: async () => [],
    searchEntities: (...args: Parameters<typeof searchEntitiesSpy>) => searchEntitiesSpy(...args),
  }) as unknown as ConnectorDefinition;

const Harness = ({ initialQuery = "" }: { initialQuery?: string }) => {
  const [query, setQuery] = useState(initialQuery);
  return <CommandPaletteContent sourceId="wd-1" query={query} setQuery={setQuery} />;
};

const textarea = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;

const placeCaret = (element: HTMLTextAreaElement, pos: number) => {
  element.setSelectionRange(pos, pos);
  fireEvent.select(element);
};

describe("PG8 — a plausible multi-word search never dead-ends on a false hint", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    // The teaching rows are part of the query syntax.
    useViewportControlsStore.getState().setPower(true);
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
    // The bootstrapped demo's scene: "volcano" is a known node kind, which is what makes
    // the first word self-pill.
    useOntologySchemaStore.setState({ nodeTags: new Set(["volcano"]) });
    // `mockReset`, not `mockClear`: tests below install their own implementations
    // (reject / never settle) and those must not leak into the next test.
    searchEntitiesSpy.mockReset();
    searchEntitiesSpy.mockImplementation(async () => []);
  });

  afterEach(() => {
    useViewportControlsStore.getState().setPower(false);
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
  });

  it("`volcano formation` never says 'Type at least 3 characters'", async () => {
    render(<Harness initialQuery="volcano formation" />);
    placeCaret(textarea(), "volcano formation".length);

    // Wait on a POSITIVE marker that the list has settled into its final state, then
    // assert the negative synchronously. A negative inside `waitFor` resolves on the
    // first tick, so it would also pass against a list that simply had not rendered yet.
    await screen.findByText('No matches for "volcano formation"');
    expect(screen.queryByText(/type at least 3 characters/i)).toBeNull();
  });

  it("`volcano formation` ends in runnable teaching rows, not a bare dead end", async () => {
    render(<Harness initialQuery="volcano formation" />);
    placeCaret(textarea(), "volcano formation".length);

    // Rows render their label as chips, so these assert on the user-visible hint text.
    // The scene's own kind makes the highlight row concrete, which is the whole point of
    // the teaching fallback.
    await screen.findByText('No matches for "volcano formation"');
    expect(
      (await screen.findAllByText("Highlight every volcano node in the Scene")).length
    ).toBeGreaterThan(0);

    // "Not a dead end" means something is actually pressable, not just that text appeared.
    const runnableRows = Array.from(document.querySelectorAll("[cmdk-item]")).filter(
      (row) => row.getAttribute("data-disabled") !== "true"
    );
    expect(runnableRows.length).toBeGreaterThan(0);
  });

  // The honest half of the same message: when the user really has typed too little AND
  // nothing else fills the list, the app must still say so. Deleting the hint instead of
  // fixing its condition would be a different regression.
  //
  // `zz`, not the card's `vo`: in this scene (and the demo's) `vo` fuzzy-matches the
  // `volcano` kind rows, so the list is never empty and no empty-state message renders at
  // all. `zz` matches nothing, which is the only state that actually reaches the hint.
  it("a genuinely too-short input that matches nothing still shows the type-more hint", async () => {
    render(<Harness initialQuery="zz" />);
    placeCaret(textarea(), "zz".length);

    await screen.findByText(/type at least 3 characters/i);
  });

  // CHARACTERISATION, not a regression pin: this passes identically with the PG8 change
  // reverted. It is here because the card named `vo` as an acceptance input and the real
  // behaviour turned out to be different from the one assumed (see the report's §1) — it
  // records what `vo` actually does so a future change that breaks it has to argue with
  // something. The behaviour it describes is owned by the fuzzy command index, not by this
  // card's gate.
  it("`vo` is not a dead end either: it fills the list with the kind rows it matches", async () => {
    render(<Harness initialQuery="vo" />);
    placeCaret(textarea(), "vo".length);

    // Several rows mention the kind (plus the footer preview), hence findAll.
    expect((await screen.findAllByText(/volcano/i)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/type at least 3 characters/i)).toBeNull();
  });

  // Mid-composition, not a dead end: the user has typed a real property phrase and the
  // caret sits in the object slot. That state has its own suggestions and must not be
  // flooded with teaching rows.
  it("`volcano country ` keeps its slot suggestions and shows no teaching rows", async () => {
    render(<Harness initialQuery="volcano country " />);
    placeCaret(textarea(), "volcano country ".length);

    await screen.findByText(/leave open/i);
    // "Try one of these" is the teaching note's hint, the reliable marker that the
    // fallback fired. It must not fire here.
    expect(screen.queryByText("Try one of these")).toBeNull();
    expect(screen.queryByText(/type at least 3 characters/i)).toBeNull();
  });

  // Review finding 2. Bare `volcano` is the subject slot with no triple intent, so the
  // slot branch returns the entity candidates and nothing else — an empty list whenever
  // the search came back with nothing, INCLUDING when it came back with nothing because
  // it failed. The teaching rows are still worth showing during an outage; the note above
  // them is not, because it asserts a search result for a search that never completed.
  it("a failed entity search never claims 'No matches', but still leaves something to do", async () => {
    searchEntitiesSpy.mockImplementation(async () => {
      throw new Error("connector down");
    });
    render(<Harness initialQuery="volcano" />);
    placeCaret(textarea(), "volcano".length);

    // Positive marker first: the outage is on screen, so the negative below is not
    // asserting against a list that simply hasn't rendered yet.
    await screen.findByText(/couldn't reach entity search/i);
    // The rows survive the outage...
    expect(
      (await screen.findAllByText("Highlight every volcano node in the Scene")).length
    ).toBeGreaterThan(0);
    // ...the claim about the search does not.
    expect(screen.queryByText(/no matches for/i)).toBeNull();
    // Review finding 6, same banner: standing owner ruling, no em dashes in user copy.
    expect(screen.getByText(/couldn't reach entity search/i).textContent).not.toContain("—");
  });

  // Review finding 3. `useEntitySearch` holds `entitySuggestions` at [] for the 250ms
  // debounce plus the network round trip. In the subject slot that empty window is
  // indistinguishable from "the search came back empty", so the teaching rows used to
  // appear and then vanish on every keystroke — and worse, they were PRESSABLE, so a fast
  // Enter could run `find <someone else>` on a user who was still typing their own term.
  it("does not offer teaching rows while the entity search is still in flight", async () => {
    const { promise, settle } = deferredSearch();
    searchEntitiesSpy.mockImplementation(() => promise);
    render(<Harness initialQuery="volcano" />);
    placeCaret(textarea(), "volcano".length);

    // The debounce has elapsed and the request is out; nothing has come back yet.
    await waitFor(() => expect(searchEntitiesSpy).toHaveBeenCalled());
    expect(screen.queryByText("Try one of these")).toBeNull();
    expect(
      Array.from(document.querySelectorAll("[cmdk-item]")).filter(
        (row) => row.getAttribute("data-disabled") !== "true"
      )
    ).toHaveLength(0);
    // And the palette says what is actually happening rather than pre-judging the result.
    await screen.findByText(/searching/i);

    // Once the search really has come back empty, the rows are the honest answer.
    settle([]);
    await screen.findByText("Try one of these");
  });

  // Whole-run review, required fix: the two flags above interact. `onStart` raised
  // `entitySearchPending` without clearing `entitySearchError`, so on a RETRY during an
  // outage both were true at once — the teaching fallback is suppressed on
  // `entitySearchPending` and `CommandEmpty` is suppressed on `entitySearchError`, so the
  // list went blank under a stale red banner for the debounce plus the round trip, on
  // every keystroke, for as long as the outage lasted. That is the same "grows and
  // collapses under the user's hands" symptom the test above exists to remove.
  it("never goes blank under a stale outage banner while a retry is in flight", async () => {
    // Both words are known kinds, so the palette is in the same self-pilling subject-slot
    // state on either side of the keystroke: the only thing that changes is that a second
    // search is now in flight.
    useOntologySchemaStore.setState({ nodeTags: new Set(["volcano", "volcanoes"]) });
    searchEntitiesSpy.mockImplementation(async () => {
      throw new Error("connector down");
    });
    render(<Harness initialQuery="volcano" />);
    placeCaret(textarea(), "volcano".length);
    await screen.findByText(/couldn't reach entity search/i);

    // The user keeps typing. The next search is scheduled and never comes back, so the
    // test can stand still inside the window rather than race it.
    const { promise } = deferredSearch();
    const callsBeforeRetry = searchEntitiesSpy.mock.calls.length;
    searchEntitiesSpy.mockImplementation(() => promise);
    fireEvent.change(textarea(), { target: { value: "volcanoes" } });
    placeCaret(textarea(), "volcanoes".length);
    await waitFor(() =>
      expect(searchEntitiesSpy.mock.calls.length).toBeGreaterThan(callsBeforeRetry)
    );

    // In that window the palette says what it is doing...
    await screen.findByText("Searching…");
    // ...and the banner, which describes a search that is no longer the current one, is
    // gone rather than sitting over an empty list.
    expect(screen.queryByText(/couldn't reach entity search/i)).toBeNull();
  });
});
