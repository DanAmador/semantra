// @vitest-environment jsdom
// Lane D finding 1: the live ⌘K palette answered "No matches" to verb-first phrases the parser
// handles, e.g. `highlight all [type = code]`. The composer pills the leading verb, a committed
// pill made the input read as a verb-less TRIPLE attempt, and the triple branch replaced the
// parser's runnable row with an (empty) slot list. A command the grammar knows is never a
// triple attempt.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runQueryCommand = vi.fn(async () => {});
vi.mock("@/entities/query/command/runQueryCommand", () => ({
  runQueryCommand: (...args: unknown[]) => runQueryCommand(...(args as [])),
}));

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";
import { queryClient } from "@/shared/api/queryClient";
import { tripleAttemptState } from "./entityTermAtCaret";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { proposalForPlan } from "@/entities/query/lib/remoteHost";
import { WIKIDATA_PROPERTY_PHRASES } from "@/entities/query/lib/wikidataConnector/queryResolver";
import {
  connectorRegistry,
  type ConnectorDefinition,
  type ConnectorId,
} from "@/entities/query/model/connector";
import {
  LOOKUP_LIMIT_DEFAULT,
  type RemoteOperation,
  type RemoteQueryResult,
} from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

/** Titles whose names read like grammar, each with the Wikidata-shaped search row it resolves to. */
const TITLES: Record<string, { id: string; label: string }> = {
  "the theory of everything": { id: "Q15885476", label: "The Theory of Everything" },
  "all quiet on the western front": { id: "Q151", label: "All Quiet on the Western Front" },
  "match point": { id: "Q208", label: "Match Point" },
};

const titleRow = (entity: { id: string; label: string }, query: string) => ({
  id: `wikidata-search:${entity.id}`,
  label: entity.label,
  hint: `${entity.id} · film`,
  group: "Structural" as const,
  confidence: 0.97,
  program: { sourceText: query, statements: [] },
  commands: [
    {
      family: "remote" as const,
      proposal: proposalForPlan(
        {
          kind: "remote",
          connectorId: "wikidata" as ConnectorId,
          sourceId: "wd-1",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity,
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
        `Bring ${entity.label} into the Scene from Wikidata.`
      ),
    },
  ],
  diagnostics: [],
  chips: [{ kind: "query" as const, label: entity.label }],
  disabled: false,
});

const stubWikidata = (): ConnectorDefinition =>
  ({
    id: "wikidata",
    label: "Wikidata",
    materialization: "client-fetch",
    defaultSceneEntry: "seedPrompt",
    capabilities: new Set(["load", "path", "search"]),
    propertyPhrases: WIKIDATA_PROPERTY_PHRASES,
    ownsNode: () => true,
    supportsRemoteOperation: (operation: RemoteOperation["kind"]) => operation === "lookup",
    executeRemoteQuery: async () => ({}) as RemoteQueryResult,
    resolveEntities: async () => [],
    searchEntities: async ({ query }: { query: string }) => {
      const entity = TITLES[query.trim().toLowerCase()];
      return entity ? [titleRow(entity, query)] : [];
    },
  }) as unknown as ConnectorDefinition;

const Harness = ({ initialQuery }: { initialQuery: string }) => {
  const [query, setQuery] = useState(initialQuery);
  return <CommandPaletteContent sourceId="wd-1" query={query} setQuery={setQuery} />;
};

const textarea = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;

const rowIds = () =>
  Array.from(document.querySelectorAll("[cmdk-item]")).map((row) => row.getAttribute("data-value"));

const renderAt = (text: string) => {
  render(<Harness initialQuery={text} />);
  const element = textarea();
  element.setSelectionRange(text.length, text.length);
  fireEvent.select(element);
};

// A real focus (React's onFocus listens for focusin, which `element.focus()` dispatches) is
// needed for `usePalettePreview`'s `active` gate; `renderAt` above only selects, which is
// enough for row assembly but not for the preview.
const renderFocused = (text: string) => {
  render(<Harness initialQuery={text} />);
  const element = textarea();
  act(() => element.focus());
  element.setSelectionRange(text.length, text.length);
  fireEvent.select(element);
};

const previewed = () => [...useOntologyPreviewStore.getState().previewedNodeIds].sort();

describe("verb-first commands reach their runnable row (lane D finding 1)", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
    useOntologySchemaStore.setState({ nodeTags: new Set(["human", "code"]) });
    runQueryCommand.mockClear();
  });

  afterEach(() => {
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
  });

  it("`highlight all [type = code]` offers its runnable row, and Enter runs it", async () => {
    renderAt("highlight all [type = code]");
    await waitFor(() => expect(rowIds()).toContain("text:primary:highlight all [type = code]"));
    expect(rowIds()).not.toContain("no-match-note");

    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    const [command] = runQueryCommand.mock.calls[0] as unknown as [QueryCommand];
    expect(command).toMatchObject({ family: "traversal", kind: "applyEffect", action: "highlight" });
  });

  it("`hide human` runs the hide it says, and keeps the typed words until then", async () => {
    renderAt("hide human");
    await waitFor(() => expect(rowIds()).toContain("text:primary:hide human"));
    expect(rowIds()).not.toContain("no-match-note");
    expect(textarea().value).toBe("hide human");

    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    const [command] = runQueryCommand.mock.calls[0] as unknown as [QueryCommand];
    expect(command).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "hide",
      source: { kind: "byKind", nodeKind: "human" },
    });
  });
});

describe("tripleAttemptState: a command is never a triple attempt", () => {
  // The composer pills a leading verb; that committed pill used to open a triple slot.
  const verbPill = (end: number) => [
    { kind: "pill" as const, range: [0, end] as [number, number], token: { category: "action" } },
  ];

  it.each([
    ["highlight all [type = code]", 9],
    ["hide human", 4],
    ["detach Wikidata", 6],
  ])("%s", (query, pillEnd) => {
    const state = tripleAttemptState(query, query.length, verbPill(pillEnd), WIKIDATA_PROPERTY_PHRASES);
    expect(state.tripleSlot).toBeNull();
  });

  it("still opens a slot for a real connection phrase", () => {
    const query = "Ada Lovelace (Q7259) place of birth ";
    const state = tripleAttemptState(
      query,
      query.length,
      [{ kind: "pill", range: [0, 20], token: { category: "entity" } }],
      WIKIDATA_PROPERTY_PHRASES
    );
    expect(state.tripleSlot).not.toBeNull();
  });
});

// Review findings, as titled in `palette-verdict.md`.
describe('C1. Typing a title that contains "all" or "everything" and pressing Enter highlights every node', () => {
  beforeEach(() => {
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
    runQueryCommand.mockClear();
  });

  afterEach(() => cleanup());

  it.each([
    ["The Theory of Everything", "Q15885476"],
    ["All Quiet on the Western Front", "Q151"],
  ])("`%s`: the film's row leads; picked, Enter looks it up with its neighbors", async (title, id) => {
    renderAt(title);
    await waitFor(() => expect(rowIds()[0]).toBe(`wikidata-search:${id}`));
    expect(
      document.querySelector('[cmdk-item][aria-selected="true"]')?.getAttribute("data-value")
    ).toBe(`wikidata-search:${id}`);

    // From outside, so a bare Enter leaves it alone.
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(runQueryCommand).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    const [command] = runQueryCommand.mock.calls[0] as unknown as [QueryCommand];
    expect(command).toMatchObject({
      family: "remote",
      proposal: { plan: { operation: { kind: "lookup", entity: { id }, depth: 1 } } },
    });
  });

  it("no whole-scene highlight row is offered for the title at all", async () => {
    renderAt("The Theory of Everything");
    await waitFor(() => expect(rowIds()).toContain("wikidata-search:Q15885476"));
    expect(rowIds().some((rowId) => rowId?.startsWith("text:"))).toBe(false);
  });
});

describe("I1. `match` makes every \"Match …\" name read as a command", () => {
  beforeEach(() => {
    useSceneDataSourceStore.getState().clearAll();
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
    runQueryCommand.mockClear();
  });

  afterEach(() => cleanup());

  it("`Match Point` is a lookup of the film once picked, with no diagnostic", async () => {
    renderAt("Match Point");
    await waitFor(() => expect(rowIds()[0]).toBe("wikidata-search:Q208"));
    expect(screen.queryByTestId("palette-diagnostic")).toBeNull();

    // From outside, so a bare Enter leaves it alone.
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(runQueryCommand).not.toHaveBeenCalled();
    fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    const [command] = runQueryCommand.mock.calls[0] as unknown as [QueryCommand];
    expect(command).toMatchObject({
      family: "remote",
      proposal: { plan: { operation: { kind: "lookup", entity: { id: "Q208" }, depth: 1 } } },
    });
    expect(textarea().value).toBe("Match Point");
  });
});

describe('I2. A pinned subject whose label contains a selector word loses its "connect it to something" rows', () => {
  const entityPill = (end: number) => [
    { kind: "pill" as const, range: [0, end] as [number, number], token: { category: "source" } },
  ];

  it.each([
    "All Quiet on the Western Front (Q151) ",
    "The Theory of Everything (Q15885476) ",
    "And Then There Were None (Q1049) ",
    "Match Point (Q208) ",
    "Hide and Seek (Q1426281) ",
  ])("%s keeps its predicate slot", (query) => {
    const state = tripleAttemptState(
      query,
      query.length,
      entityPill(query.trimEnd().length),
      WIKIDATA_PROPERTY_PHRASES
    );
    expect(state.tripleSlot?.slot).toBe("predicate");
  });
});

// N1: a leading lens verb ("dim") whose remainder ("sum") fuzzy-matched a scene kind ("human")
// used to default-select a runnable `dim kind:human` row and preview it before Enter, then
// dispatch it on Enter — silently dimming every human node instead of searching for the food
// entity. Fixed by (1) orderSuggestions.ts's runnable gate on the lens-verb branch and (2)
// resolveSource.ts's nodeKind fuzzy confidence floor, which stops "sum" from resolving to
// "human" at all.
describe("N1. A leading lens verb whose remainder fuzzy-matches a scene kind silently runs the wrong effect", () => {
  beforeEach(() => {
    useSceneDataSourceStore.getState().clearAll();
    const brain = createGraphologyBrain();
    for (const [id, type] of [
      ["n1", "human"],
      ["n2", "human"],
    ] as const) {
      brain.mutate.addNode(id, { id, label: id, type });
    }
    useGraphStore.setState({ brain });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
    useOntologySchemaStore.setState({ nodeTags: new Set(["human"]) });
    useOntologyPreviewStore.getState().clearAll();
    runQueryCommand.mockClear();
  });

  afterEach(() => {
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
    useOntologyPreviewStore.getState().clearAll();
  });

  it('"Dim Sum" never previews and never dispatches a dim-every-human effect on Enter', async () => {
    renderFocused("Dim Sum");

    // Give the preview's own settle timer (120ms) plenty of room to fire if it were going to.
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(previewed()).toEqual([]);

    fireEvent.keyDown(textarea(), { key: "Enter" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(runQueryCommand).not.toHaveBeenCalled();
  });
});

// N1 (round 3): one rule for fuzzy authority. A plain name the user typed must never silently
// drive an effect. Every parsed row carries how its source was resolved (explicit grammar, an
// exact name, a confident kind typo, or a fuzzy guess), and only the first three may lead the
// list, be the default row, preview, or run on a bare Enter. A realistic scene, with real
// labels a fuzzy matcher can trip over.
const REALISTIC_SCENE: ReadonlyArray<readonly [string, string, string]> = [
  ["Q37030", "Samuel Beckett", "human"],
  ["Q244441", "Pete Seeger", "human"],
  ["Q8573", "Sun Yat-sen", "human"],
  ["Q7259", "Ada Lovelace", "Person"],
  ["Q181795", "Sunset Boulevard", "film"],
  ["Q211372", "Some Like It Hot", "film"],
  ["Q1156215", "Decca Records", "record label"],
  ["Q1299", "The Beatles", "musical group"],
  ["Q2085", "Twin Peaks", "tv series"],
  ["Q8663", "Korean War", "war"],
  ["Q1187608", "The Ed Sullivan Show", "show"],
];
const REALISTIC_KINDS = [
  "human",
  "film",
  "musical group",
  "tv series",
  "war",
  "show",
  "Person",
  "record label",
];
const idsOfType = (...types: string[]) =>
  REALISTIC_SCENE.filter(([, , type]) => types.includes(type))
    .map(([id]) => id)
    .sort();
const ALL_IDS = REALISTIC_SCENE.map(([id]) => id).sort();

/** A Wikidata stub whose search answers every term with a title row, like the live search does for a real title. */
const stubTitleSearch = (answers: boolean): ConnectorDefinition =>
  ({
    ...stubWikidata(),
    searchEntities: async ({ query }: { query: string }) =>
      answers && query.trim().length > 0
        ? [titleRow({ id: "Q99000001", label: query.trim() }, query)]
        : [],
  }) as unknown as ConnectorDefinition;

const selectedRowId = () =>
  document.querySelector('[cmdk-item][aria-selected="true"]')?.getAttribute("data-value");

const traversalCalls = () =>
  (runQueryCommand.mock.calls as unknown as Array<[QueryCommand]>)
    .map(([command]) => command)
    .filter((command) => command.family === "traversal");

const installScene = (answers: boolean) => {
  useSceneDataSourceStore.getState().clearAll();
  const brain = createGraphologyBrain();
  for (const [id, label, type] of REALISTIC_SCENE) {
    brain.mutate.addNode(id, { id, label, type });
  }
  useGraphStore.setState({ brain });
  useCommandPaletteStore.setState({ phase: { kind: "browse" } });
  useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
  connectorRegistry.register(stubTitleSearch(answers));
  useOntologySchemaStore.setState({ nodeTags: new Set(REALISTIC_KINDS) });
};

// Past the preview's own settle timer (120ms), so a preview that was going to fire has fired.
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 450)));

describe("N1 (round 3). A plain name the user typed never silently drives an effect", () => {
  let previewWrites: string[][] = [];
  let unsubscribe: () => void = () => {};

  beforeEach(() => {
    installScene(true);
    useOntologyPreviewStore.getState().clearAll();
    runQueryCommand.mockClear();
    previewWrites = [];
    // Every preview write, not just the last one: a fuzzy row that flashed a preview while
    // the entity search was still out and was then cleared must still fail.
    unsubscribe = useOntologyPreviewStore.subscribe((state) => {
      const ids = [...state.previewedNodeIds];
      if (ids.length > 0) previewWrites.push(ids.sort());
    });
  });

  afterEach(() => {
    unsubscribe();
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
    useOntologyPreviewStore.getState().clearAll();
  });

  it.each(["Dim Sum", "Hide and Seek", "Label Records", "Attract Mode", "Hide Nothing", "Hide Us", "Man"])(
    "`%s`: the entity row leads, nothing previews, and a bare Enter runs no scene effect",
    async (title) => {
      renderFocused(title);
      await waitFor(() => expect(rowIds()[0]).toBe("wikidata-search:Q99000001"));
      expect(selectedRowId()).toBe("wikidata-search:Q99000001");
      await settle();
      expect(previewWrites).toEqual([]);

      fireEvent.keyDown(textarea(), { key: "Enter" });
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(traversalCalls()).toEqual([]);
    }
  );

  it.each(["Dim Sum", "Hide and Seek", "Label Records", "Attract Mode", "Hide Nothing", "Hide Us", "Man"])(
    "`%s` with no search results yet: nothing previews and a bare Enter runs nothing",
    async (title) => {
      installScene(false);
      renderFocused(title);
      await settle();
      expect(previewWrites).toEqual([]);

      fireEvent.keyDown(textarea(), { key: "Enter" });
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(traversalCalls()).toEqual([]);
    }
  );

  it("with no search results, the footer says a guessed row needs picking", async () => {
    installScene(false);
    renderFocused("Dim Sum");
    await waitFor(() => expect(selectedRowId()).toMatch(/^text:/));
    expect(screen.getByTestId("palette-footer-hint").textContent).toMatch(/Press ↓, then ↵\.$/);
  });

  it.each<[string, string, string[]]>([
    ["dim kind:human", "dim", idsOfType("human")],
    ["dim human", "dim", idsOfType("human")],
    ["dim humans", "dim", idsOfType("human")],
    ["highlight [type = film]", "highlight", idsOfType("film")],
    ["hide Person", "hide", idsOfType("Person")],
    ["hide persn", "hide", idsOfType("Person")],
    ["hide fim", "hide", idsOfType("film")],
    ["hide all", "hide", ALL_IDS],
    ["hide everything", "hide", ALL_IDS],
    ["dim Samuel Beckett", "dim", ["Q37030"]],
    ["hide tv series", "hide", idsOfType("tv series")],
    ["hide Samuel Beckett (Q37030) ", "hide", ["Q37030"]],
  ])("`%s` leads, previews, and runs on Enter", async (input, action, preview) => {
    renderFocused(input);
    await waitFor(() => expect(rowIds()[0]).toMatch(/^text:/));
    expect(selectedRowId()).toBe(rowIds()[0]);
    await waitFor(() => expect(previewed()).toEqual(preview));

    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(traversalCalls()).toHaveLength(1));
    expect(traversalCalls()[0]).toMatchObject({ kind: "applyEffect", action });
  });

  it("a fuzzy row the user arrows to and presses Enter on still runs", async () => {
    renderFocused("Dim Sum");
    await waitFor(() => expect(rowIds()[0]).toBe("wikidata-search:Q99000001"));
    await waitFor(() => expect(rowIds().some((id) => id?.startsWith("text:"))).toBe(true));

    for (let step = 0; step < 10 && !selectedRowId()?.startsWith("text:"); step += 1) {
      fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    }
    expect(selectedRowId()).toMatch(/^text:/);
    // Highlighted on purpose, so it may preview now.
    await waitFor(() => expect(previewWrites.length).toBeGreaterThan(0));

    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(traversalCalls()).toHaveLength(1));
    expect(traversalCalls()[0]).toMatchObject({ kind: "applyEffect", action: "dim" });
  });
});

// N2 (round 4): hover is not a pick. The pointer may move the highlight (cmdk does that), but
// only an arrow key landing on a guessed row, or a click on it, is the deliberate pick the
// ruling asks for. A resting pointer that twitches over the list must not turn a guess into
// the Enter target ("Man" + hover + Enter used to hide every human).
const rowElement = (rowId: string) => {
  const element = Array.from(document.querySelectorAll("[cmdk-item]")).find(
    (row) => row.getAttribute("data-value") === rowId
  );
  if (!element) throw new Error(`no row ${rowId}`);
  return element;
};

/** The pointer passing over a row, through both channels a browser fires: the row's own
 * `mousemove` (`onPointerMoved`) and cmdk's `pointermove`. */
const hover = (rowId: string) => {
  const element = rowElement(rowId);
  fireEvent.mouseMove(element, { movementX: 2, movementY: 1 });
  fireEvent.pointerMove(element);
};

describe("N2 (round 4). Hover moves the highlight but never picks a guessed row", () => {
  let previewWrites: string[][] = [];
  let unsubscribe: () => void = () => {};

  beforeEach(() => {
    installScene(true);
    useOntologyPreviewStore.getState().clearAll();
    runQueryCommand.mockClear();
    previewWrites = [];
    unsubscribe = useOntologyPreviewStore.subscribe((state) => {
      const ids = [...state.previewedNodeIds];
      if (ids.length > 0) previewWrites.push(ids.sort());
    });
  });

  afterEach(() => {
    unsubscribe();
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
    useOntologyPreviewStore.getState().clearAll();
  });

  /** The guessed row each title offers below its entity row. */
  const GUESSES: Array<[string, (id: string) => boolean, string]> = [
    ["Dim Sum", (id) => id.startsWith("text:"), "dim"],
    ["Man", (id) => id === "hide-kind:human", "hideKind"],
  ];

  const guessedRow = async (title: string, isGuess: (id: string) => boolean) => {
    renderFocused(title);
    await waitFor(() => expect(rowIds()[0]).toBe("wikidata-search:Q99000001"));
    await waitFor(() => expect(rowIds().some((id) => id !== null && isGuess(id))).toBe(true));
    return rowIds().find((id) => id !== null && isGuess(id)) as string;
  };

  /** `dim` for a dim effect, `hideKind` for a kind toggle. */
  const kindOf = (command: QueryCommand) =>
    command.family !== "traversal"
      ? command.family
      : command.kind === "applyEffect"
        ? command.action
        : command.kind;

  // Each pointer channel on its own. A browser fires both on the way in; cmdk's pointermove
  // alone fires when the pointer rests on a row the arrow keys have since moved away from.
  const CHANNELS: Array<[string, (element: Element) => void]> = [
    ["the row's mousemove", (element) => fireEvent.mouseMove(element, { movementX: 2, movementY: 1 })],
    ["cmdk's pointermove", (element) => fireEvent.pointerMove(element)],
    ["both", (element) => (fireEvent.mouseMove(element, { movementX: 2, movementY: 1 }), fireEvent.pointerMove(element))],
  ];
  const GUESS_HOVERS = GUESSES.flatMap(([title, isGuess]) =>
    CHANNELS.map(([channel, fire]) => [title, channel, isGuess, fire] as const)
  );

  it.each(GUESS_HOVERS)(
    "`%s`, hovered through %s: the guessed row highlights, yet nothing previews and a bare Enter runs nothing",
    async (title, _channel, isGuess, fire) => {
      const guess = await guessedRow(title, isGuess);

      fire(rowElement(guess));
      await waitFor(() => expect(selectedRowId()).toBe(guess));
      await settle();
      expect(previewWrites).toEqual([]);

      fireEvent.keyDown(textarea(), { key: "Enter" });
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(runQueryCommand).not.toHaveBeenCalled();
    }
  );

  it.each(GUESSES)(
    "`%s`: after a hover, an arrow key landing on the same guessed row picks it, and Enter runs it",
    async (title, isGuess, effect) => {
      const guess = await guessedRow(title, isGuess);
      hover(guess);
      await waitFor(() => expect(selectedRowId()).toBe(guess));

      // Off the row and round the list back onto it, with the arrow keys alone.
      fireEvent.keyDown(textarea(), { key: "ArrowDown" });
      for (let step = 0; step < 20 && selectedRowId() !== guess; step += 1) {
        fireEvent.keyDown(textarea(), { key: "ArrowDown" });
      }
      expect(selectedRowId()).toBe(guess);

      fireEvent.keyDown(textarea(), { key: "Enter" });
      await waitFor(() => expect(traversalCalls()).toHaveLength(1));
      expect(kindOf(traversalCalls()[0] as QueryCommand)).toBe(effect);
    }
  );

  it.each(GUESSES)("`%s`: clicking the guessed row runs it", async (title, isGuess, effect) => {
    const guess = await guessedRow(title, isGuess);

    fireEvent.click(rowElement(guess));
    await waitFor(() => expect(traversalCalls()).toHaveLength(1));
    expect(kindOf(traversalCalls()[0] as QueryCommand)).toBe(effect);
  });

  it("hovering the fallback row that is already highlighted does not pick it", async () => {
    installScene(false);
    renderFocused("Dim Sum");
    await waitFor(() => expect(selectedRowId()).toMatch(/^text:/));
    const fallback = selectedRowId() as string;

    hover(fallback);
    await settle();
    expect(selectedRowId()).toBe(fallback);
    expect(previewWrites).toEqual([]);
    expect(screen.getByTestId("palette-footer-hint").textContent).toMatch(/Press ↓, then ↵\.$/);

    fireEvent.keyDown(textarea(), { key: "Enter" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it.each(GUESSES)(
    "`%s`: with the pointer resting on the guessed row, arrowing away and a pointer twitch do not pick it",
    async (title, isGuess) => {
      const guess = await guessedRow(title, isGuess);
      hover(guess);
      await waitFor(() => expect(selectedRowId()).toBe(guess));

      // The arrow keys move off the row; the pointer, still over it, twitches. Only cmdk's
      // pointermove fires (the pointer never left the row, so there is no mouseenter).
      // The first arrow down picks the row under the highlight, the next one moves on.
      fireEvent.keyDown(textarea(), { key: "ArrowDown" });
      fireEvent.keyDown(textarea(), { key: "ArrowDown" });
      await waitFor(() => expect(selectedRowId()).not.toBe(guess));
      fireEvent.pointerMove(rowElement(guess));
      await waitFor(() => expect(selectedRowId()).toBe(guess));
      await settle();
      expect(previewWrites).toEqual([]);

      fireEvent.keyDown(textarea(), { key: "Enter" });
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(runQueryCommand).not.toHaveBeenCalled();
    }
  );

  it("a row picked with the arrow keys stays picked when the pointer passes over it", async () => {
    const guess = await guessedRow("Dim Sum", (id) => id.startsWith("text:"));
    for (let step = 0; step < 20 && selectedRowId() !== guess; step += 1) {
      fireEvent.keyDown(textarea(), { key: "ArrowDown" });
    }
    expect(selectedRowId()).toBe(guess);

    hover(guess);
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(traversalCalls()).toHaveLength(1));
    expect(traversalCalls()[0]).toMatchObject({ kind: "applyEffect", action: "dim" });
  });

  it("hover still moves the highlight: hovering a sure row makes Enter act on that row", async () => {
    renderFocused("dim human");
    await waitFor(() => expect(rowIds()).toContain("wikidata-search:Q99000001"));
    expect(selectedRowId()).toMatch(/^text:/);

    hover("wikidata-search:Q99000001");
    await waitFor(() => expect(selectedRowId()).toBe("wikidata-search:Q99000001"));

    // Inside a verb phrase an entity row pins itself into the text; the default `dim` row
    // it displaced does not run.
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(textarea().value).toContain("(Q99000001)"));
    expect(traversalCalls()).toEqual([]);
  });
});
