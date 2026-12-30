// @vitest-environment jsdom
// #60 one-Enter find (audit F01): typing a name and pressing Enter ONCE on the entity row
// brings that entity and its neighbours into the scene. Multi-term input (path, find X
// where, triples) keeps the old behavior: Enter pins the entity into the phrase and the
// proposal card stages what will run.
//
// Full-mount on purpose: the decision is made from composer state (verb, property phrase,
// committed pills) that only exists when the whole palette is rendered.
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
import type { QueryCommand } from "@/entities/query/command/queryCommand";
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

const PROPERTY_PHRASES = ["place of birth", "country"];
const HUMAN: ResolvedEntity = { id: "Q5", label: "human" };

const resolveEntitiesSpy = vi.fn(async ({ query }: { query: string }): Promise<ResolvedEntity[]> => {
  const term = query.trim().toLowerCase();
  return term === "q5" || term === "human" ? [HUMAN] : [];
});

/** The depth-0 lookup the production connector puts on an entity-search row. */
const depth0Lookup: QueryCommand = {
  family: "remote",
  proposal: proposalForPlan(
    {
      kind: "remote",
      connectorId: "wikidata" as ConnectorId,
      sourceId: "wd-1",
      sourceName: "Wikidata",
      operation: {
        kind: "lookup",
        entity: HUMAN,
        depth: 0,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      },
    },
    "Bring human into the Scene from Wikidata."
  ),
};

/** A lookup row from a DIFFERENT source than the palette's lookup host (an imported file). */
const otherSourceRow = {
  id: "imported-lookup:n1",
  label: "Ada",
  hint: "From notes.json",
  group: "Structural" as const,
  confidence: 0.8,
  program: { sourceText: "ada", statements: [] },
  commands: [
    {
      family: "remote" as const,
      proposal: proposalForPlan(
        {
          kind: "remote",
          connectorId: "imported" as ConnectorId,
          sourceId: "file-1",
          sourceName: "notes.json",
          operation: {
            kind: "lookup",
            entity: { id: "n1", label: "Ada" },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
        "Bring Ada into the Scene from notes.json."
      ),
    },
  ],
  diagnostics: [],
  chips: [{ kind: "source" as const, label: "notes.json" }],
  disabled: false,
};

const WIKIDATA_ITEM: ResolvedEntity = { id: "Q2013", label: "Wikidata" };

/**
 * Held searches, for the stale-rows case: while `holdSearch` is set every search waits here
 * until the test releases it. A queue, so no caller is orphaned.
 */
let holdSearch = false;
const heldSearches: Array<() => void> = [];

const searchEntitiesSpy = vi.fn(async ({ query }: { query: string }) => {
  if (holdSearch) {
    await new Promise<void>((resolve) => heldSearches.push(resolve));
  }
  const term = query.trim().toLowerCase();
  if (term.startsWith("ada")) return [otherSourceRow];
  if (term.startsWith("wikidata")) {
    return [
      {
        id: "wikidata-search:Q2013",
        label: "Wikidata",
        hint: "Q2013 · free knowledge database project",
        group: "Structural" as const,
        confidence: 0.95,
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
                  entity: WIKIDATA_ITEM,
                  depth: 0,
                  direction: "both",
                  limit: LOOKUP_LIMIT_DEFAULT,
                },
              },
              "Bring Wikidata into the Scene from Wikidata."
            ),
          },
        ],
        diagnostics: [],
        chips: [{ kind: "query" as const, label: "Wikidata" }],
        disabled: false,
      },
    ];
  }
  if (!term.split(/\s+/).some((word) => word.startsWith("hum"))) return [];
  return [
    {
      id: "wikidata-search:Q5",
      label: "human",
      hint: "Q5 · common name of Homo sapiens",
      group: "Structural" as const,
      confidence: 0.95,
      program: { sourceText: query, statements: [] },
      commands: [depth0Lookup],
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
    supportsRemoteOperation: (operation: RemoteOperation["kind"]) =>
      operation === "lookup" || operation === "path",
    executeRemoteQuery: async () => ({}) as RemoteQueryResult,
    resolveEntities: (...args: Parameters<typeof resolveEntitiesSpy>) =>
      resolveEntitiesSpy(...args),
    searchEntities: (...args: Parameters<typeof searchEntitiesSpy>) => searchEntitiesSpy(...args),
  }) as unknown as ConnectorDefinition;

const Harness = ({ initialQuery, onClose }: { initialQuery: string; onClose: () => void }) => {
  const [query, setQuery] = useState(initialQuery);
  return (
    <CommandPaletteContent sourceId="wd-1" query={query} setQuery={setQuery} onClose={onClose} />
  );
};

const textarea = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;

const placeCaret = (element: HTMLTextAreaElement, pos: number) => {
  element.setSelectionRange(pos, pos);
  fireEvent.select(element);
};

const footerHint = () => screen.getByTestId("palette-footer-hint").textContent ?? "";

/** The footer's `Tab` key cap. Matched on the kbd itself: its "Autocomplete" caption is a bare text node beside it, which no text query can isolate. */
const footerAdvertisesTab = () =>
  Array.from(document.querySelectorAll("kbd")).some((kbd) => kbd.textContent === "Tab");

const entityRowElement = () =>
  document.querySelector('[cmdk-item][data-value="wikidata-search:Q5"]') as HTMLElement | null;

/** Renders with `text` typed and the caret at its end, then waits for the entity row. */
const typeAndAwaitEntityRow = async (text: string, onClose = vi.fn()) => {
  render(<Harness initialQuery={text} onClose={onClose} />);
  placeCaret(textarea(), text.length);
  await waitFor(() => expect(entityRowElement()).not.toBeNull());
  return onClose;
};

/** The command the first `runQueryCommand` call dispatched (the mock is typed argument-less). */
const firstRunCommand = (): unknown => (runQueryCommand.mock.calls[0] as unknown as [unknown])[0];

const lookupOf = (command: unknown): RemoteOperation => {
  const remote = command as Extract<QueryCommand, { family: "remote" }>;
  expect(remote.family).toBe("remote");
  return remote.proposal.plan.operation;
};

/** A row from outside is picked, then run: a bare Enter never brings one in. */
const pickAndEnter = () => {
  fireEvent.keyDown(textarea(), { key: "ArrowDown" });
  fireEvent.keyDown(textarea(), { key: "Enter" });
};

describe("#60 one-Enter find", () => {
  beforeEach(() => {
    useGraphStore.setState({ brain: createGraphologyBrain() });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
    runQueryCommand.mockClear();
    resolveEntitiesSpy.mockClear();
    searchEntitiesSpy.mockClear();
    holdSearch = false;
    heldSearches.length = 0;
  });

  afterEach(() => {
    // Drain rather than drop: a held search must settle before the next test mounts.
    holdSearch = false;
    for (const release of heldSearches.splice(0)) release();
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
  });

  it("a bare Enter on an outside hit brings nothing in and keeps the text", async () => {
    const onClose = await typeAndAwaitEntityRow("human");
    fireEvent.keyDown(textarea(), { key: "Enter" });
    expect(runQueryCommand).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(textarea().value).toBe("human");
  });

  it("Enter on a picked entity row runs ONE lookup of that entity with its neighbors, then closes", async () => {
    const onClose = await typeAndAwaitEntityRow("human");

    pickAndEnter();

    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    expect(lookupOf(firstRunCommand())).toEqual({
      kind: "lookup",
      entity: HUMAN,
      depth: 1,
      direction: "both",
      limit: LOOKUP_LIMIT_DEFAULT,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    // Nothing was staged: the phrase was not rewritten into a pill.
    expect(textarea().value).toBe("human");
  });

  // Review M6: `runQueryCommand` is mocked here, so this pins the dispatch shape only. That the
  // remote family mints `origin: "user"` with labels on (so it frames and labels) is pinned
  // unmocked in runQueryCommand.test.ts ("mints the user's fetch with labels on").
  it("dispatches a resolved remote lookup bound to the palette's source", async () => {
    await typeAndAwaitEntityRow("human");
    pickAndEnter();
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    const [command, context] = runQueryCommand.mock.calls[0] as unknown as [
      Extract<QueryCommand, { family: "remote" }>,
      { sourceId?: string },
    ];
    // Remote commands mint through `handleRemoteCommand`, which stamps `origin: "user"`; the
    // palette must not route this around it (e.g. a system query or a direct ingest).
    expect(command.family).toBe("remote");
    expect(command.proposal.unresolved).toEqual([]);
    expect(context).toEqual({ sourceId: "wd-1" });
  });

  it("clicking the entity row does the same as Enter", async () => {
    await typeAndAwaitEntityRow("human");
    entityRowElement()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    expect(lookupOf(firstRunCommand())).toMatchObject({ depth: 1 });
  });

  it("the footer says what Enter will do before it is pressed, short enough not to clip", async () => {
    await typeAndAwaitEntityRow("human");
    expect(footerHint()).toBe("Bring human and its neighbors. Press ↓, then ↵.");
    expect(footerHint()).not.toContain("—");
  });

  it("the selected row itself shows that neighbors come along", async () => {
    await typeAndAwaitEntityRow("human");
    expect(entityRowElement()!.getAttribute("aria-selected")).toBe("true");
    expect(entityRowElement()!.textContent).toContain("with neighbors");
  });

  it("a row that pins (grammar input) makes no neighbors promise", async () => {
    await typeAndAwaitEntityRow("find hum");
    expect(entityRowElement()!.textContent).not.toContain("neighbors");
  });

  it("Tab pins the entity instead, so the step-by-step path is still one key away", async () => {
    await typeAndAwaitEntityRow("human");
    expect(footerAdvertisesTab()).toBe(true);

    fireEvent.keyDown(textarea(), { key: "Tab" });

    await waitFor(() => expect(textarea().value).toBe("human (Q5) "));
    expect(runQueryCommand).not.toHaveBeenCalled();
    // ...and the pinned entity's own default action is still the entity alone.
    await screen.findByLabelText("Remote query review");
    expect(footerHint()).toBe("Bring human into the Scene from Wikidata.");
  });

  it("grammar input keeps the staged card: Enter on the row pins the entity into `find …`", async () => {
    await typeAndAwaitEntityRow("find hum");

    fireEvent.keyDown(textarea(), { key: "Enter" });

    await waitFor(() => expect(textarea().value).toBe("find human (Q5) "));
    expect(runQueryCommand).not.toHaveBeenCalled();
    // Review M2: the card this test is named after, staged for the pinned phrase.
    await waitFor(() =>
      expect(screen.getByLabelText("Remote query review").textContent).toContain("Q5")
    );
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("a path phrase keeps pinning endpoints instead of running", async () => {
    const text = "fetch path Ada to hum";
    render(<Harness initialQuery={text} onClose={vi.fn()} />);
    placeCaret(textarea(), text.length);
    await waitFor(() => expect(entityRowElement()).not.toBeNull());
    entityRowElement()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await waitFor(() => expect(textarea().value).toBe("fetch path Ada to human (Q5) "));
    expect(runQueryCommand).not.toHaveBeenCalled();
    // Review M2: the path card is staged (Run blocked on the unresolved "Ada"), not run.
    await waitFor(() =>
      expect(screen.getByLabelText("Remote query review").textContent).toContain("Q5")
    );
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("a connection phrase keeps pinning the object instead of running", async () => {
    const text = "human (Q5) place of birth hum";
    render(<Harness initialQuery={text} onClose={vi.fn()} />);
    placeCaret(textarea(), text.length);
    await waitFor(() => expect(entityRowElement()).not.toBeNull());

    fireEvent.keyDown(textarea(), { key: "Enter" });

    await waitFor(() => expect(textarea().value).toBe("human (Q5) place of birth human (Q5) "));
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  // Review I1: rows outlive a term change for the debounce plus the round trip. A fast Enter
  // there used to run the PREVIOUS term's top hit with its whole neighborhood.
  it("a fast Enter while a newer search is out runs nothing, and the fresh rows run as normal", async () => {
    await typeAndAwaitEntityRow("hum");
    holdSearch = true;

    fireEvent.change(textarea(), { target: { value: "humb", selectionStart: 4 } });
    await waitFor(() => expect(footerHint()).toBe("Still searching for what you typed"));
    expect(entityRowElement()!.textContent).not.toContain("with neighbors");
    expect(footerAdvertisesTab()).toBe(false);

    fireEvent.keyDown(textarea(), { key: "Enter" });
    entityRowElement()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    fireEvent.keyDown(textarea(), { key: "Tab" });

    expect(runQueryCommand).not.toHaveBeenCalled();
    expect(textarea().value).toBe("humb");

    // The newer search lands: its rows answer "humb", and one can be picked and run again.
    await waitFor(() => expect(heldSearches.length).toBeGreaterThan(0));
    holdSearch = false;
    for (const release of heldSearches.splice(0)) release();
    await waitFor(() => expect(footerHint()).toBe("Bring human and its neighbors. Press ↓, then ↵."));
    pickAndEnter();
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    expect(lookupOf(firstRunCommand())).toMatchObject({ depth: 1 });
  });

  // Review I2: every command the grammar knows is not a bare search. `detach Wikidata` used
  // to be able to make the Wikidata item (Q2013) the selected one-Enter row.
  const assertNoLookupRan = () => {
    for (const call of runQueryCommand.mock.calls as unknown as Array<[QueryCommand]>) {
      const [command] = call;
      expect(
        command.family === "remote" && command.proposal.plan.operation.kind === "lookup"
      ).toBe(false);
    }
  };

  it("`detach Wikidata` never runs a lookup", async () => {
    const text = "detach Wikidata";
    render(<Harness initialQuery={text} onClose={vi.fn()} />);
    placeCaret(textarea(), text.length);
    // Let any search the text triggers settle (debounce plus the stub's round trip).
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(document.body.textContent).not.toContain("with neighbors");

    fireEvent.keyDown(textarea(), { key: "Enter" });
    document
      .querySelector('[cmdk-item][aria-selected="true"]')
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 50));

    assertNoLookupRan();
  });

  // The same rule where the connector search DOES return an entity row for command text: the
  // composer does not pill `attract` or an `@handle`, so these search the whole phrase.
  it.each(["attract human", "@q1 human"])(
    "`%s`: the entity row pins instead of running",
    async (text) => {
      render(<Harness initialQuery={text} onClose={vi.fn()} />);
      placeCaret(textarea(), text.length);
      await waitFor(() => expect(entityRowElement()).not.toBeNull());
      expect(entityRowElement()!.textContent).not.toContain("with neighbors");
      expect(footerHint()).not.toContain("neighbors");

      fireEvent.keyDown(textarea(), { key: "Enter" });
      entityRowElement()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 50));

      assertNoLookupRan();
    }
  );

  // Review I3: a row from another source than the lookup host cannot be pinned (its ref would
  // re-resolve against the wrong connector). Tab must not corrupt the input, and the footer
  // must not advertise it. Enter still runs the row against its own source.
  it("Tab on another source's row neither corrupts the input nor is advertised", async () => {
    const text = "ada";
    render(<Harness initialQuery={text} onClose={vi.fn()} />);
    placeCaret(textarea(), text.length);
    await waitFor(() =>
      expect(document.querySelector('[cmdk-item][data-value="imported-lookup:n1"]')).not.toBeNull()
    );
    expect(footerAdvertisesTab()).toBe(false);

    fireEvent.keyDown(textarea(), { key: "Tab" });
    expect(textarea().value).toBe("ada");

    pickAndEnter();
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    const command = firstRunCommand() as Extract<QueryCommand, { family: "remote" }>;
    expect(command.proposal.plan).toMatchObject({ sourceId: "file-1", operation: { depth: 1 } });
  });

  // Review M5: Tab on an entity row in grammar input pins into the phrase instead of
  // replacing the whole phrase with the row's label (which dropped the verb).
  it("Tab in grammar input pins the entity into the phrase, keeping the verb", async () => {
    await typeAndAwaitEntityRow("find hum");
    expect(footerAdvertisesTab()).toBe(true);
    fireEvent.keyDown(textarea(), { key: "Tab" });
    await waitFor(() => expect(textarea().value).toBe("find human (Q5) "));
    expect(runQueryCommand).not.toHaveBeenCalled();
  });
});
