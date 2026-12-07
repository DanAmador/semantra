// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runQueryCommand = vi.fn(async () => {});
vi.mock("@/entities/query/command/runQueryCommand", () => ({
  runQueryCommand: (...args: unknown[]) => runQueryCommand(...(args as [])),
}));

import { PathComposer } from "./PathComposer";
import type { ConnectorSearch, LocalEntity } from "./slotComposerKit";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import {
  connectorRegistry,
  type ConnectorDefinition,
} from "@/entities/query/model/connector";
import type { RemoteOperation, RemoteQueryResult } from "@/entities/query/model/remoteQuery";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";
import { Command } from "@/shared/ui";

installCommandPaletteDom();

afterEach(() => {
  cleanup();
});

describe("PathComposer footer copy (PG5 item 1)", () => {
  it("labels the commit key 'Select', never composer-internal 'Lock'", () => {
    const { container } = render(
      <Command>
        <PathComposer
          sourceId="test-source"
          connectorId={undefined}
          localEntities={[]}
          connectorSearch={undefined}
          onExit={vi.fn()}
          onClose={vi.fn()}
        />
      </Command>
    );

    // The hint strip is one text run (`↵ Select`) alongside sibling `<kbd>` glyphs, so this
    // checks the rendered text directly rather than RTL's single-node text matcher.
    expect(container.textContent).toContain("Select");
    expect(container.textContent).not.toContain("Lock");
  });
});

// #77 (audit F18): typing A, Enter, B, Enter used to put BOTH names in From and leave
// "Add at least one target". Enter now sets the start and moves on to the target; Enter on
// the target runs the path. Shift+Enter keeps adding endpoints on the same side.
const stubWikidata = (): ConnectorDefinition =>
  ({
    id: "wikidata",
    label: "Wikidata",
    materialization: "client-fetch",
    defaultSceneEntry: "seedPrompt",
    capabilities: new Set(["load", "seed", "path", "search"]),
    ownsNode: () => true,
    supportsRemoteOperation: (operation: RemoteOperation["kind"]) =>
      operation === "lookup" || operation === "path",
    executeRemoteQuery: async () => ({}) as RemoteQueryResult,
  }) as unknown as ConnectorDefinition;

/** Loaded graph nodes: the composer's instant (no-network) candidates. */
const LOCAL: LocalEntity[] = [
  { id: "Q7259", label: "Ada Lovelace" },
  { id: "Q46633", label: "Charles Babbage" },
  { id: "Q1035", label: "Charles Darwin" },
];

const renderComposer = (
  options: { connectorSearch?: ConnectorSearch; localEntities?: LocalEntity[] } = {}
) => {
  const onClose = vi.fn();
  render(
    <Command>
      <PathComposer
        sourceId="wd-1"
        connectorId={"wikidata" as never}
        localEntities={options.localEntities ?? LOCAL}
        connectorSearch={options.connectorSearch}
        // No route among what is drawn: the bound source finds it (#262).
        sceneRoute={() => false}
        onExit={vi.fn()}
        onClose={onClose}
      />
    </Command>
  );
  return { onClose };
};

const fromInput = () => screen.getByPlaceholderText(/From entity|Add more/) as HTMLInputElement;
const toInput = () => screen.getAllByRole("textbox")[1] as HTMLInputElement;

const type = (input: HTMLInputElement, text: string) =>
  fireEvent.change(input, { target: { value: text } });

const pathOf = (call: unknown) =>
  (call as Extract<QueryCommand, { family: "remote" }>).proposal.plan.operation as Extract<
    RemoteOperation,
    { kind: "path" }
  >;

describe("PathComposer: A, Enter, B, Enter (#77)", () => {
  beforeEach(() => {
    runQueryCommand.mockClear();
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    connectorRegistry.register(stubWikidata());
  });

  it("sets one start and one target, then runs the path and closes", async () => {
    const { onClose } = renderComposer();

    type(fromInput(), "Ada");
    await screen.findByText("Ada Lovelace");
    fireEvent.keyDown(fromInput(), { key: "Enter" });

    // Enter set the start and moved on: the target input has focus.
    await waitFor(() => expect(document.activeElement).toBe(toInput()));

    type(toInput(), "Babb");
    await screen.findByText("Charles Babbage");
    fireEvent.keyDown(toInput(), { key: "Enter" });

    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    const [command, context] = runQueryCommand.mock.calls[0] as unknown as [unknown, unknown];
    const operation = pathOf(command);
    expect(operation.sources.map((e) => e.id)).toEqual(["Q7259"]);
    expect(operation.targets.map((e) => e.id)).toEqual(["Q46633"]);
    expect(context).toEqual({ sourceId: "wd-1" });
    // The composer closes once the source has answered (#262: a progress line until then).
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("Shift+Enter keeps adding starts; a many-ended path is reviewed before it runs", async () => {
    renderComposer();

    type(fromInput(), "Ada");
    await screen.findByText("Ada Lovelace");
    fireEvent.keyDown(fromInput(), { key: "Enter", shiftKey: true });
    // Still on the start side, with Ada pinned.
    expect(document.activeElement).toBe(fromInput());

    type(fromInput(), "Darw");
    await screen.findByText("Charles Darwin");
    fireEvent.keyDown(fromInput(), { key: "Enter" });
    await waitFor(() => expect(document.activeElement).toBe(toInput()));

    type(toInput(), "Babb");
    await screen.findByText("Charles Babbage");
    fireEvent.keyDown(toInput(), { key: "Enter" });

    // Two starts: the review tray, not an immediate run.
    await screen.findByText(/Confirm path search/i);
    expect(runQueryCommand).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() => expect(runQueryCommand).toHaveBeenCalledTimes(1));
    const operation = pathOf(runQueryCommand.mock.calls[0]![0 as never]);
    expect(operation.sources.map((e) => e.id)).toEqual(["Q7259", "Q1035"]);
    expect(operation.targets.map((e) => e.id)).toEqual(["Q46633"]);
  });

  it("Shift+Enter on the target side adds another target instead of running", async () => {
    renderComposer();

    type(fromInput(), "Ada");
    await screen.findByText("Ada Lovelace");
    fireEvent.keyDown(fromInput(), { key: "Enter" });
    await waitFor(() => expect(document.activeElement).toBe(toInput()));

    type(toInput(), "Babb");
    await screen.findByText("Charles Babbage");
    fireEvent.keyDown(toInput(), { key: "Enter", shiftKey: true });

    expect(runQueryCommand).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(toInput());
  });

  it("the footer says what Enter and Shift+Enter do on each side", async () => {
    const { container } = render(
      <Command>
        <PathComposer
          sourceId="wd-1"
          connectorId={"wikidata" as never}
          localEntities={LOCAL}
          connectorSearch={undefined}
          onExit={vi.fn()}
          onClose={vi.fn()}
        />
      </Command>
    );
    // Review M4: Enter here sets the START and moves on, so the hint says so.
    expect(container.textContent).toContain(
      "Enter to go to the target, Shift+Enter to add another start"
    );
    expect(container.textContent).not.toContain("—");

    type(fromInput(), "Ada");
    await screen.findByText("Ada Lovelace");
    fireEvent.keyDown(fromInput(), { key: "Enter" });
    await waitFor(() =>
      expect(container.textContent).toContain(
        "Enter to find the path, Tab to add a focus phrase, Shift+Enter to add another target"
      )
    );
  });

  // Review M3: the optional focus phrase is one key away, not hidden behind Shift+Enter + Tab.
  it("Tab on a target pins it and moves to the focus phrase instead of running", async () => {
    renderComposer();

    type(fromInput(), "Ada");
    await screen.findByText("Ada Lovelace");
    fireEvent.keyDown(fromInput(), { key: "Enter" });
    await waitFor(() => expect(document.activeElement).toBe(toInput()));

    type(toInput(), "Babb");
    await screen.findByText("Charles Babbage");
    fireEvent.keyDown(toInput(), { key: "Tab" });

    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByPlaceholderText("Optional focus phrase"))
    );
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  // The #60 lesson, here: now that the target's Enter RUNS, a candidate list that still
  // answers the previous text must not be picked by a fast Enter.
  it("a fast Enter while the search for newer text is still out picks nothing", async () => {
    let hold = false;
    const held: Array<() => void> = [];
    const connectorSearch: ConnectorSearch = async ({ query }) => {
      if (hold) await new Promise<void>((resolve) => held.push(resolve));
      return query.toLowerCase().startsWith("mar")
        ? [{ id: "Q7186", label: query.toLowerCase().startsWith("marie") ? "Marie Curie" : "Mars" }]
        : [];
    };
    renderComposer({ connectorSearch, localEntities: [] });

    type(fromInput(), "Mar");
    await screen.findByText("Mars");
    hold = true;
    type(fromInput(), "Marie");
    fireEvent.keyDown(fromInput(), { key: "Enter" });

    // Nothing was pinned from the stale "Mar" list, and focus did not move on.
    expect(screen.queryByTitle(/Q7186 · click to remove/)).toBeNull();
    expect(document.activeElement).toBe(fromInput());

    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    hold = false;
    for (const release of held.splice(0)) release();
    await screen.findByText("Marie Curie");
    fireEvent.keyDown(fromInput(), { key: "Enter" });
    await screen.findByTitle(/Q7186 · click to remove/);
  });
});
