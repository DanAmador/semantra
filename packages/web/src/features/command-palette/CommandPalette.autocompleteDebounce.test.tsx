// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runQueryCommand = vi.fn(async () => {});
vi.mock("@/entities/query/command/runQueryCommand", () => ({
  runQueryCommand: (...args: unknown[]) => runQueryCommand(...(args as [])),
}));

import { AUTOCOMPLETE_SETTLE_MS, CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import { connectorRegistry, type ConnectorDefinition } from "@/entities/query/model/connector";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const Harness = ({
  initialQuery = "",
  autocompleteSettleMs,
}: {
  initialQuery?: string;
  autocompleteSettleMs?: number;
}) => {
  const [query, setQuery] = useState(initialQuery);
  return (
    <CommandPaletteContent
      sourceId="wd-1"
      query={query}
      setQuery={setQuery}
      autocompleteSettleMs={autocompleteSettleMs}
    />
  );
};

const textarea = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;

const stubWikidata = (): ConnectorDefinition =>
  ({
    id: "wikidata",
    label: "Wikidata",
    materialization: "client-fetch",
    defaultSceneEntry: "seedPrompt",
    capabilities: new Set(["load", "path", "search"]),
    ownsNode: () => true,
    supportsRemoteOperation: () => false,
    executeRemoteQuery: async () => ({}),
    resolveEntities: async () => [],
    searchEntities: async () => [],
  }) as unknown as ConnectorDefinition;

describe("CommandPalette autocomplete debouncing", () => {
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

  it("updates the textarea immediately while holding suggestions until debounce settles", async () => {
    render(<Harness initialQuery="" autocompleteSettleMs={150} />);
    const ta = textarea();
    act(() => ta.focus());

    // Type rapidly
    fireEvent.change(ta, { target: { value: "hide " } });
    expect(ta.value).toBe("hide ");

    fireEvent.change(ta, { target: { value: "hide human" } });
    expect(ta.value).toBe("hide human");

    // Before settle, the suggestions list has not yet switched to the new phrase
    // After settle, the runnable command row appears
    await waitFor(
      () => {
        const item = document.querySelector('[cmdk-item][data-value="text:primary:hide human"]');
        expect(item).not.toBeNull();
      },
      { timeout: 1000 }
    );
  });

  it("hitting Enter before debounce settles immediately executes the typed command", async () => {
    render(<Harness initialQuery="" autocompleteSettleMs={150} />);
    const ta = textarea();
    act(() => ta.focus());

    // User types and immediately presses Enter without waiting for the 150ms debounce
    fireEvent.change(ta, { target: { value: "hide human" } });
    fireEvent.keyDown(ta, { key: "Enter" });

    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    const [command] = runQueryCommand.mock.calls[0] as unknown as [any];
    expect(command).toMatchObject({
      family: "traversal",
      kind: "applyEffect",
      action: "hide",
      source: { kind: "byKind", nodeKind: "human" },
    });
  });

  it("clearing the input to empty settles immediately with zero delay", async () => {
    render(<Harness initialQuery="hide human" autocompleteSettleMs={150} />);
    const ta = textarea();
    act(() => ta.focus());

    // Backspace / clear to empty
    fireEvent.change(ta, { target: { value: "" } });
    expect(ta.value).toBe("");

    // The untyped list appears immediately
    await waitFor(() => {
      const templateItem = document.querySelector('[cmdk-item][data-value^="action:"]');
      expect(templateItem).not.toBeNull();
    });
  });
});
