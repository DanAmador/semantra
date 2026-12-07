// @vitest-environment jsdom
// #80: queries felt inert until run. The highlighted palette row now previews its effect on
// nodes already in the scene, through the existing transient `system:preview` query (its
// input store, `ontologyPreviewStore`, the same one the Queries panel's row hover writes),
// never a side store. And the parse diagnostics the composer already computes show under the
// input, so a command that cannot run says why.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import type { ConnectorDefinition } from "@/entities/query/model/connector";
import { connectorRegistry } from "@/entities/query/model/connector";
import type { RemoteOperation, RemoteQueryResult } from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { SYSTEM_PREVIEW_QUERY_ID, getTransientQueries } from "@/features/scene/derivation/systemQueries";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const Harness = ({ initialQuery }: { initialQuery: string }) => {
  const [query, setQuery] = useState(initialQuery);
  return <CommandPaletteContent sourceId="wd-1" query={query} setQuery={setQuery} />;
};

const textarea = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;

const renderFocused = (text: string) => {
  const view = render(<Harness initialQuery={text} />);
  const element = textarea();
  // A real focus (React's onFocus listens for focusin, which `element.focus()` dispatches).
  act(() => element.focus());
  element.setSelectionRange(text.length, text.length);
  fireEvent.select(element);
  return view;
};

const previewed = () => [...useOntologyPreviewStore.getState().previewedNodeIds].sort();

describe("#80: the highlighted row previews its effect", () => {
  beforeEach(() => {
    // Sources first: clearing the scene's sources also resets the brain, so the test brain
    // has to be installed after it.
    useSceneDataSourceStore.getState().clearAll();
    const brain = createGraphologyBrain();
    for (const [id, type] of [
      ["n1", "human"],
      ["n2", "human"],
      ["n3", "city"],
    ] as const) {
      brain.mutate.addNode(id, { id, label: id, type });
    }
    useGraphStore.setState({ brain });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useOntologySchemaStore.setState({ nodeTags: new Set(["human", "city"]) });
    useOntologyPreviewStore.getState().clearAll();
  });

  afterEach(() => {
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
    useOntologyPreviewStore.getState().clearAll();
  });

  it("highlighting a lens row sets the preview query's node set to what it would touch", async () => {
    renderFocused("highlight human");

    await waitFor(() => expect(previewed()).toEqual(["n1", "n2"]));
    // Through the transient system query, not a side store: the frame's query set carries it.
    const preview = getTransientQueries(useGraphStore.getState().brain).find(
      (entry) => entry.query.id === SYSTEM_PREVIEW_QUERY_ID
    );
    expect(preview).toBeDefined();
  });

  it("follows the highlighted row as the text changes", async () => {
    renderFocused("highlight human");
    await waitFor(() => expect(previewed()).toEqual(["n1", "n2"]));

    fireEvent.change(textarea(), { target: { value: "highlight city", selectionStart: 14 } });
    await waitFor(() => expect(previewed()).toEqual(["n3"]));
  });

  it("closing the palette clears the preview", async () => {
    const view = renderFocused("highlight human");
    await waitFor(() => expect(previewed()).toEqual(["n1", "n2"]));

    view.unmount();
    expect(previewed()).toEqual([]);
  });

  it("leaving the input clears the preview", async () => {
    renderFocused("highlight human");
    await waitFor(() => expect(previewed()).toEqual(["n1", "n2"]));

    act(() => textarea().blur());
    await waitFor(() => expect(previewed()).toEqual([]));
  });

  it("a plain search previews nothing", async () => {
    renderFocused("Ada Lovelace");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(previewed()).toEqual([]);
  });

  it("a command that cannot run shows why, under the input, in plain words", async () => {
    renderFocused("highlight human[year]");
    const note = await screen.findByTestId("palette-diagnostic", {}, { timeout: 2000 });
    expect(note.textContent).toBe('Add a comparison to "year", like [year = value].');
  });

  // Review M2: not while the command is still being typed.
  it("the diagnostic waits for typing to pause", async () => {
    renderFocused("highlight human");
    fireEvent.change(textarea(), { target: { value: "highlight human[year]", selectionStart: 21 } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(screen.queryByTestId("palette-diagnostic")).toBeNull();
    await screen.findByTestId("palette-diagnostic", {}, { timeout: 2000 });
  });

  it("a plain search shows no diagnostic", async () => {
    renderFocused("Ada Lovelace");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByTestId("palette-diagnostic")).toBeNull();
  });
});

// Review C1 / M7: a half-typed or complete NAME must never light up the whole scene, and an
// unchanged highlighted row must not rewrite the preview (the loop the preview could reopen).
describe("#80 preview, after review", () => {
  /** A connector whose search answers late, so rows keep arriving under a settled preview. */
  const lateSearch = vi.fn(async ({ query }: { query: string }) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    return [
      {
        id: `wikidata-search:Q${query.length}`,
        label: query,
        hint: "a late search row",
        group: "Structural" as const,
        confidence: 0.5,
        program: { sourceText: query, statements: [] },
        commands: [],
        diagnostics: [],
        chips: [],
        disabled: false,
      },
    ];
  });

  beforeEach(() => {
    useSceneDataSourceStore.getState().clearAll();
    const brain = createGraphologyBrain();
    for (const [id, type] of [
      ["n1", "human"],
      ["n2", "human"],
      ["n3", "city"],
    ] as const) {
      brain.mutate.addNode(id, { id, label: id, type });
    }
    useGraphStore.setState({ brain });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register({
      id: "wikidata",
      label: "Wikidata",
      materialization: "client-fetch",
      defaultSceneEntry: "seedPrompt",
      capabilities: new Set(["search"]),
      ownsNode: () => true,
      supportsRemoteOperation: (operation: RemoteOperation["kind"]) => operation === "lookup",
      executeRemoteQuery: async () => ({}) as RemoteQueryResult,
      searchEntities: (...args: Parameters<typeof lateSearch>) => lateSearch(...args),
    } as unknown as ConnectorDefinition);
    useOntologySchemaStore.setState({ nodeTags: new Set(["human", "city"]) });
    useOntologyPreviewStore.getState().clearAll();
  });

  afterEach(() => {
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
    useOntologyPreviewStore.getState().clearAll();
  });

  it.each(["The Theory of Everything", "All", "All Quiet on the Western Front"])(
    "the name `%s` never lights up the scene",
    async (title) => {
      renderFocused(title);
      await new Promise((resolve) => setTimeout(resolve, 450));
      expect(previewed()).toEqual([]);
    }
  );

  it("an unchanged highlighted row causes no further preview writes as rows arrive", async () => {
    renderFocused("highlight human");
    await waitFor(() => expect(previewed()).toEqual(["n1", "n2"]));

    let writes = 0;
    const unsubscribe = useOntologyPreviewStore.subscribe(() => {
      writes += 1;
    });
    // Late search rows land (and re-assemble the list) under the same highlighted row.
    await waitFor(() => expect(lateSearch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 450));
    unsubscribe();

    expect(writes).toBe(0);
    expect(previewed()).toEqual(["n1", "n2"]);
  });
});
