// @vitest-environment jsdom
// PG6 — a committed entity must have ONE visible default action, and the footer must
// always describe the row Enter will run.
//
// Live repro this suite is built from: type `volcano`, Enter (commits the
// `volcano (Q8072)` pill). Since #60 a plain search's Enter RUNS the entity with its
// neighbours (CommandPalette.oneEnter.test.tsx), so this suite reaches the committed pill the
// way a user now does: Tab pins the entity row. The dropdown becomes a bare property list, the footer promises
// one thing, and a second Enter does another, because the resolved proposal row is
// PREPENDED into the list asynchronously and every selection below it slides down one.
//
// Full-mount rather than unit level on purpose: the defect only exists in the composition
// (entity pill -> property slot -> async proposal prepend -> index-keyed selection), so a
// unit test of any one link could not have caught it.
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
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import type { ConnectorDefinition, ConnectorId } from "@/entities/query/model/connector";
import { connectorRegistry } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import type {
  RemoteOperation,
  RemoteQueryResult,
  ResolvedEntity,
} from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

/** Two real Wikidata phrases, so "the user arrowed off the first one" is expressible. */
const PROPERTY_PHRASES = ["place of birth", "country"];

const HUMAN: ResolvedEntity = { id: "Q5", label: "human" };

/**
 * The connector's id/label lookup, behind a gate the test opens by hand. The proposal
 * arriving is the event this whole card is about, so it has to be an instant the test
 * chooses rather than a race it has to guess the width of.
 *
 * The held resolvers are a QUEUE, not one slot. `parseRemoteQuery`'s ref-confirming lookup
 * calls this twice for an unconfirmed ref, and the 200ms debounce can leave more than one
 * parse in flight; a single slot would be overwritten by the later caller and the earlier
 * promise would never settle. That is not a test failure, it is a hung suite.
 */
let gateResolve = false;
const heldResolvers: Array<() => void> = [];
const resolveEntitiesSpy = vi.fn(async ({ query }: { query: string }): Promise<ResolvedEntity[]> => {
  if (gateResolve) {
    await new Promise<void>((resolve) => {
      heldResolvers.push(resolve);
    });
  }
  const term = query.trim().toLowerCase();
  return term === "q5" || term === "human" ? [HUMAN] : [];
});

/**
 * The `depth 0` lookup a real entity-search row carries, built the way the production
 * connector builds it (`wikidataConnector/search.ts`). NOT decoration: the palette's
 * `isRunnableSuggestion` reads `commands.length`, so a `commands: []` row is one the
 * palette refuses to run — a shape production never produces. A stub without them makes
 * every Enter in this suite exercise the non-runnable path instead of the real one.
 */
const lookupCommand = {
  family: "remote" as const,
  proposal: proposalForPlan(
    {
      kind: "remote" as const,
      connectorId: "wikidata" as ConnectorId,
      sourceId: "wd-1",
      sourceName: "Wikidata",
      operation: {
        kind: "lookup" as const,
        entity: HUMAN,
        depth: 0 as const,
        direction: "both" as const,
        limit: LOOKUP_LIMIT_DEFAULT,
      },
    },
    "Bring human into the Scene from Wikidata."
  ),
};

const searchEntitiesSpy = vi.fn(async ({ query }: { query: string }) => {
  const term = query.trim().toLowerCase();
  if (!term.startsWith("hum")) return [];
  return [
    {
      id: "wikidata-search:Q5",
      label: "human",
      hint: "Q5 · common name of Homo sapiens",
      group: "Structural" as const,
      confidence: 0.95,
      program: { sourceText: query, statements: [] },
      commands: [lookupCommand],
      diagnostics: [],
      chips: [{ kind: "query" as const, label: "human" }],
      disabled: false,
    },
  ];
});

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
    resolveEntities: (...args: Parameters<typeof resolveEntitiesSpy>) =>
      resolveEntitiesSpy(...args),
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

/** Waits for the connector's `human (Q5)` row. Matched on the row id: #76 renders the id and
 * the description as separate elements (mono literal, sans prose), so no text query spans both. */
const awaitEntityRow = async () =>
  waitFor(() =>
    expect(document.querySelector('[cmdk-item][data-value="wikidata-search:Q5"]')).not.toBeNull()
  );

/** What the footer currently says about the selected row. */
const footerHint = () => screen.getByTestId("palette-footer-hint").textContent ?? "";

/** The row cmdk is actually pointing at, as the user sees it. */
const selectedRowText = () =>
  document.querySelector('[cmdk-item][aria-selected="true"]')?.textContent ?? "";

/**
 * Waits for the property rows to be on screen. Matched on the rows' own ids rather than
 * their text: a phrase renders three times inside one row (label, chip, hint), so a text
 * query resolves to "multiple elements" rather than to the row.
 */
const awaitPropertyRows = async () =>
  waitFor(() =>
    expect(document.querySelectorAll('[cmdk-item][data-value^="triple-property-"]').length)
      .toBeGreaterThan(0)
  );

/** Opens the resolve gate and releases EVERY held call, so none is orphaned. */
const releasePendingResolve = async () => {
  await waitFor(() => expect(heldResolvers.length).toBeGreaterThan(0));
  gateResolve = false;
  for (const release of heldResolvers.splice(0)) release();
};

/**
 * Reaches the pre-resolve window the way a user reaches it: type the term, take the
 * connector's row, and let the commit teach the palette that `Q5` is `human`.
 *
 * Pre-seeding the query with `human (Q5) ` instead would be cheaper and WRONG, because the
 * synthesised lead row is deliberately withheld from that state. `Label (Id)` is a shape
 * anything can wear — a pasted `Mercury (planet)` wears it — so the row is gated on the id
 * appearing in `entityLabels`, the ids this session has actually seen a connector resolve
 * (see `bareRefProposalCandidate`). A test that seeded the text alone would be asserting the
 * row for a state the app only reaches by paste or restore, where promising a lookup of QID
 * `planet` is precisely the bug. Committing through the real path is what populates the map,
 * and it is the card's own `human ⇥ ↵` path (Tab pins since #60; Enter runs).
 *
 * The gate closes BEFORE the committing Tab: the commit is what kicks the proposal off, so
 * holding it from its very first call is the only way this window stays open to be inspected.
 */
const commitPillWithResolveHeld = async () => {
  render(<Harness initialQuery="human" />);
  placeCaret(textarea(), "human".length);
  await awaitEntityRow();
  gateResolve = true;
  fireEvent.keyDown(textarea(), { key: "Tab" });
  await waitFor(() => expect(textarea().value).toBe("human (Q5) "));
  // Nothing has come back from the connector: this is the window, not its far side.
  expect(screen.queryByLabelText("Remote query review")).toBeNull();
};

describe("PG6 — one visible default action for a committed entity", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
    gateResolve = false;
    heldResolvers.length = 0;
    runQueryCommand.mockClear();
    resolveEntitiesSpy.mockClear();
    searchEntitiesSpy.mockClear();
  });

  afterEach(() => {
    cleanup();
    // Drain rather than drop: an unsettled promise held past teardown keeps a microtask
    // chain (and the render it resumes into) alive across tests.
    gateResolve = false;
    for (const release of heldResolvers.splice(0)) release();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
  });

  // The card's acceptance, end to end: type a word, pin it, Enter, and the thing is in the
  // scene. Tab commits the entity ref (since #60 a plain search's first Enter runs the
  // entity with its neighbours instead); Enter then runs the default action the list now
  // leads with, which is the entity alone.
  it("type a word, Tab, Enter: the entity ends up in the scene", async () => {
    render(<Harness initialQuery="human" />);
    placeCaret(textarea(), "human".length);

    await awaitEntityRow();
    fireEvent.keyDown(textarea(), { key: "Tab" });
    await waitFor(() => expect(textarea().value).toBe("human (Q5) "));

    await screen.findByLabelText("Remote query review");
    expect(selectedRowText()).toContain("Bring human into the Scene");
    // The footer is the palette's single hint surface, so on this row it says what Enter
    // will DO, not the canonical query text the row's `hint` field happens to carry.
    expect(footerHint()).toBe("Bring human into the Scene from Wikidata.");

    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
  });

  // Contract point 1: the resolved "bring it into the scene" row leads the list and is
  // what Enter runs when the user has not navigated.
  it("the committed entity's default action leads the list and is what Enter runs", async () => {
    render(<Harness initialQuery="human (Q5) " />);
    placeCaret(textarea(), "human (Q5) ".length);

    await screen.findByLabelText("Remote query review");

    const rows = Array.from(document.querySelectorAll("[cmdk-item]"));
    expect(rows[0]?.textContent).toContain("Bring human into the Scene");
    expect(selectedRowText()).toContain("Bring human into the Scene");

    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
  });

  // Contract point 1, the half "true once the network comes back" does not satisfy. The
  // card's acceptance is `volcano ↵ ↵`, and the second ↵ lands inside the 200ms debounce
  // plus the connector round trip on any slow network. The commit that minted the pill also
  // taught the palette that `Q5` is `human`, and the lookup host is a synchronous registry
  // read, so the row is built entirely from memory and waits for nothing.
  it("the default action leads the list BEFORE the proposal resolves, and Enter runs it there", async () => {
    await commitPillWithResolveHeld();

    await awaitPropertyRows();

    const rows = Array.from(document.querySelectorAll("[cmdk-item]"));
    expect(rows[0]?.textContent).toContain("Bring human into the Scene");
    expect(selectedRowText()).toContain("Bring human into the Scene");
    expect(footerHint()).toContain("Bring human into the Scene");

    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
  });

  // ...and the row the resolved proposal replaces it with is the SAME row: same id, same
  // position, same count. The prepend that this card's race was built on does not happen
  // for a bare committed ref any more, so there is no shape change to steal a selection.
  it("the resolved proposal replaces the synthesised row in place, not by prepending", async () => {
    await commitPillWithResolveHeld();

    await awaitPropertyRows();
    const before = Array.from(document.querySelectorAll("[cmdk-item]")).map((row) =>
      row.getAttribute("data-value")
    );

    await releasePendingResolve();
    await screen.findByLabelText("Remote query review");

    expect(
      Array.from(document.querySelectorAll("[cmdk-item]")).map((row) =>
        row.getAttribute("data-value")
      )
    ).toEqual(before);
  });

  // Contract point 1, second half: the property rows are still one arrow key away, but
  // they are labelled as the alternative rather than presented as the whole answer.
  it("property rows render below the default action under a plain-language heading", async () => {
    render(<Harness initialQuery="human (Q5) " />);
    placeCaret(textarea(), "human (Q5) ".length);

    await screen.findByLabelText("Remote query review");

    const heading = await screen.findByText(/or connect it/i);
    expect(heading.textContent).not.toContain("—");
    expect(heading.textContent?.toLowerCase()).not.toMatch(/slot|predicate|triple/);

    // Still one arrow key away, and Enter there still COMMITS the property rather than
    // running the default action.
    fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    await waitFor(() => expect(selectedRowText()).toContain("place of birth"));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(textarea().value).toBe("human (Q5) place of birth "));
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  // Requirement 3, the direction the card's mechanism actually breaks. The synthesised lead
  // row means the resolved proposal no longer PREPENDS past the user's pick for a bare ref
  // (pinned above), so what this exercises now is the other way selection can be stolen:
  // the row the user is on is re-rendered under a new component (plain row to proposal card),
  // which unmounts a cmdk item and can fire its `selectFirstItem`. The index-shift direction
  // itself is unit-pinned in paletteSelection.test.ts.
  it("an arriving default action does not steal a selection the user made", async () => {
    await commitPillWithResolveHeld();

    // Stand still in the pre-proposal window: no resolved proposal yet.
    await awaitPropertyRows();

    // The user deliberately moves off the default action, past the first property row.
    fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    await waitFor(() => expect(selectedRowText()).toContain("place of birth"));
    fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    await waitFor(() => expect(selectedRowText()).toContain("country"));

    // ...and only then does the proposal land.
    await releasePendingResolve();
    await screen.findByLabelText("Remote query review");

    expect(selectedRowText()).toContain("country");
    expect(footerHint()).toContain("country");
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(textarea().value).toBe("human (Q5) country "));
  });

  // The other direction of requirement 3: an untouched selection stays on the default action
  // across the resolve, and Enter runs it on the far side too. (With the lead row now
  // synthesised the default no longer has to TAKE the selection from a property row — it
  // holds it the whole time, which is the outcome the card asked for. Enter in the near
  // window is pinned separately above.)
  it("an untouched selection sits on the default action on BOTH sides of the resolve", async () => {
    await commitPillWithResolveHeld();

    await awaitPropertyRows();
    expect(selectedRowText()).toContain("Bring human into the Scene");

    await releasePendingResolve();
    await screen.findByLabelText("Remote query review");

    expect(selectedRowText()).toContain("Bring human into the Scene");
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
  });

  // Requirement 2, stated as an invariant rather than a sequence: at every instant the
  // footer describes the row Enter will run. Sampled across the whole async lifecycle of
  // the proposal (before it is asked for, in flight, and settled).
  it("the footer describes the selected row at every instant of the proposal's lifecycle", async () => {
    gateResolve = true;
    render(<Harness initialQuery="human (Q5) " />);
    placeCaret(textarea(), "human (Q5) ".length);

    await awaitPropertyRows();
    expect(selectedRowText()).toContain(footerHint());

    await waitFor(() => expect(resolveEntitiesSpy).toHaveBeenCalled());
    expect(selectedRowText()).toContain(footerHint());

    await releasePendingResolve();
    await screen.findByLabelText("Remote query review");
    expect(selectedRowText()).toContain(footerHint());
  });

  // Contract point 3: the input's own "add an action to run" hint is a second hint
  // surface that contradicts the footer. A resolved entity ref carries no DSL "action",
  // so the local composer says there is nothing to run while the footer describes
  // exactly what Enter will do.
  it("the input never advertises 'add an action to run' while a row is selected", async () => {
    gateResolve = true;
    render(<Harness initialQuery="human (Q5) " />);
    placeCaret(textarea(), "human (Q5) ".length);

    await awaitPropertyRows();
    expect(screen.queryByText("add an action to run")).toBeNull();

    await releasePendingResolve();
    await screen.findByLabelText("Remote query review");
    expect(screen.queryByText("add an action to run")).toBeNull();
  });

  // Requirement 4: engine vocabulary must not survive into the copy a first-timer reads.
  it("no property row describes itself with engine vocabulary", async () => {
    render(<Harness initialQuery="human (Q5) " />);
    placeCaret(textarea(), "human (Q5) ".length);

    await awaitPropertyRows();
    const rowText = Array.from(document.querySelectorAll("[cmdk-item]"))
      .map((row) => row.textContent ?? "")
      .join(" ");
    // Same three words the heading test scans for, at parity: nothing in the property-slot
    // state renders "slot" today (the `? (leave open)` row is gated out of it), so including
    // it costs nothing and guards row copy against the same drift.
    expect(rowText.toLowerCase()).not.toMatch(/slot|predicate|triple/);
    expect(rowText).not.toContain("—");
  });

  // Requirement 5: the composer path must not regress. With the property phrase already
  // in the text the caret is past it, the object suggestions are in charge, and the
  // "or connect it" heading has no business appearing.
  it("the object-slot composer path keeps its own suggestions and shows no connect heading", async () => {
    render(<Harness initialQuery="human (Q5) place of birth hum" />);
    placeCaret(textarea(), "human (Q5) place of birth hum".length);

    await awaitEntityRow();
    expect(screen.queryByText(/or connect it/i)).toBeNull();
  });

  // Requirement 5: Tab still autocompletes the selected row into the phrase rather than
  // replacing it, on the same `activeSuggestion` the footer describes.
  it("Tab still splices the selected property row into the phrase", async () => {
    render(<Harness initialQuery="human (Q5) " />);
    placeCaret(textarea(), "human (Q5) ".length);

    await screen.findByLabelText("Remote query review");
    fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    await waitFor(() => expect(selectedRowText()).toContain("place of birth"));

    fireEvent.keyDown(textarea(), { key: "Tab" });
    await waitFor(() => expect(textarea().value).toBe("human (Q5) place of birth "));
  });

  // Requirement 5: whole-pill Backspace. Both halves, because only the pair can fail for the
  // reason the name claims: "the handler declined" alone is equally true of a handler that
  // never consulted `deletePillBefore` at all.
  it("Backspace declines at a pill's trailing-space boundary, then takes the whole pill", async () => {
    render(<Harness initialQuery="human (Q5) " />);
    const element = textarea();
    placeCaret(element, "human (Q5) ".length);
    // Waiting for the resolve is load-bearing, not throat-clearing: the ref becomes a real
    // PILL only once the proposal has taught the palette `Q5 -> human`
    // (`learnEntityLabels`). Before that the composer sees three unrelated tokens and this
    // test would pass while exercising nothing.
    await screen.findByLabelText("Remote query review");

    // At the trailing-space boundary there is no pill ending at the caret, so the handler
    // declines and the browser's own Backspace removes the space.
    expect(fireEvent.keyDown(element, { key: "Backspace" })).toBe(true);
    expect(element.value).toBe("human (Q5) ");

    // The browser removed it. Now the caret is flush against the pill and the SAME handler
    // must take the pill whole, not erode the trailing `)` and re-resolve to nonsense.
    fireEvent.change(element, { target: { value: "human (Q5)" } });
    placeCaret(element, "human (Q5)".length);
    await waitFor(() => expect(element.value).toBe("human (Q5)"));

    expect(fireEvent.keyDown(element, { key: "Backspace" })).toBe(false);
    await waitFor(() => expect(element.value).toBe(""));
  });
});
