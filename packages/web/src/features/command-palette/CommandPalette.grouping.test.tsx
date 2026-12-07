// @vitest-environment jsdom
// #123: the palette's `group by` row. Typing `group by <key>` offers the keys the data has, and
// Enter makes the Grouping line. A key that is only a close guess ("comunity") is offered but
// never runs on a bare Enter (the resolution-confidence rule), and `group by …` is never sent
// to the connector's entity search. #124: `hide`, `show` and `highlight` name a Group of the
// active Grouping, with the same rules.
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
import { groupHideCommand } from "@/entities/query/command/groupEffects";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { connectorRegistry, type ConnectorDefinition } from "@/entities/query/model/connector";
import type { RemoteOperation, RemoteQueryResult } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { commandGroupsOf } from "@/features/query-authoring/commandGroups";
import { getActiveGroupings } from "@/features/scene/derivation/groupings/activeGroupings";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

const searchEntities = vi.fn(async (_request: { query: string }) => []);

const stubWikidata = (): ConnectorDefinition =>
  ({
    id: "wikidata",
    label: "Wikidata",
    materialization: "client-fetch",
    defaultSceneEntry: "seedPrompt",
    capabilities: new Set(["load", "path", "search"]),
    ownsNode: () => true,
    supportsRemoteOperation: (operation: RemoteOperation["kind"]) => operation === "lookup",
    executeRemoteQuery: async () => ({}) as RemoteQueryResult,
    resolveEntities: async () => [],
    searchEntities,
  }) as unknown as ConnectorDefinition;

// A Graphify-shaped scene: paths, communities, kinds and a containment link.
const SCENE = {
  nodes: [
    { id: "main", label: "main.ts", type: "code", properties: { community: 1, source_file: "src/main.ts" } },
    { id: "a", label: "a.ts", type: "code", properties: { community: 1, source_file: "src/a.ts" } },
    { id: "b", label: "b.ts", type: "code", properties: { community: 1, source_file: "src/b.ts" } },
    { id: "c", label: "c.ts", type: "code", properties: { community: 1, source_file: "src/c.ts" } },
    { id: "util", label: "util.ts", type: "code", properties: { community: 3, source_file: "src/lib/util.ts" } },
    { id: "readme", label: "README.md", type: "document", properties: { community: 2, source_file: "docs/README.md" } },
    { id: "guide", label: "guide.md", type: "document", properties: { community: 2, source_file: "docs/guide.md" } },
    { id: "faq", label: "faq.md", type: "document", properties: { community: 2, source_file: "docs/faq.md" } },
  ],
  links: [
    { id: "main-a", source: "main", target: "a", type: "contains" },
    { id: "main-b", source: "main", target: "b", type: "calls" },
    { id: "readme-guide", source: "readme", target: "guide", type: "references" },
  ],
};

const Harness = ({ initialQuery }: { initialQuery: string }) => {
  const [query, setQuery] = useState(initialQuery);
  return <CommandPaletteContent sourceId="wd-1" query={query} setQuery={setQuery} />;
};

const textarea = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;
const rowIds = () =>
  Array.from(document.querySelectorAll("[cmdk-item]")).map((row) => row.getAttribute("data-value"));
const selectedRowId = () =>
  document.querySelector('[cmdk-item][aria-selected="true"]')?.getAttribute("data-value") ?? null;
const rowElement = (rowId: string) => {
  const element = Array.from(document.querySelectorAll("[cmdk-item]")).find(
    (row) => row.getAttribute("data-value") === rowId
  );
  if (!element) throw new Error(`no row ${rowId}`);
  return element;
};

const renderAt = (text: string) => {
  render(<Harness initialQuery={text} />);
  const element = textarea();
  act(() => element.focus());
  element.setSelectionRange(text.length, text.length);
  fireEvent.select(element);
};

/** Past the entity-search debounce and the diagnostic settle. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 700)));

const groupingCalls = () =>
  (runQueryCommand.mock.calls as unknown as [QueryCommand][])
    .map(([command]) => command)
    .filter((command) => command.family === "grouping");

describe("the palette's group by row (#123)", () => {
  beforeEach(async () => {
    // Sources first: clearing them clears the scene.
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    connectorRegistry.register(stubWikidata());
    runQueryCommand.mockClear();
    searchEntities.mockClear();
  });

  afterEach(() => cleanup());

  it("`group by community` leads with its row, and Enter makes the Grouping line", async () => {
    renderAt("group by community");
    await waitFor(() => expect(selectedRowId()).toBe("grouping:group by community"));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(groupingCalls()).toHaveLength(1));
    expect(groupingCalls()[0]).toEqual({
      family: "grouping",
      kind: "add",
      spec: { keys: [{ kind: "field", field: "community" }] },
    });
  });

  it("`group [kind = code] by folder then community` runs as typed", async () => {
    renderAt("group [kind = code] by folder then community");
    await waitFor(() =>
      expect(selectedRowId()).toBe("grouping:group [kind = code] by folder then community")
    );
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(groupingCalls()).toHaveLength(1));
    expect(groupingCalls()[0]).toMatchObject({
      spec: {
        keys: [{ kind: "folder" }, { kind: "field", field: "community" }],
        scope: { kind: "byKind", nodeKind: "code" },
      },
    });
  });

  it("offers the scene's keys after `group by`, and a bare Enter runs none of them", async () => {
    renderAt("group by ");
    await waitFor(() => expect(rowIds()).toContain("grouping:group by folder"));
    expect(rowIds()).toEqual(
      expect.arrayContaining([
        "grouping:group by community",
        "grouping:group by kind",
        "grouping:group by communities",
        // The built-in role fact (#144); the relations follow past the rows the palette shows.
        "grouping:group by role",
      ])
    );
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await settle();
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("a typo'd key is offered, but only runs once picked", async () => {
    renderAt("group by comunity");
    await waitFor(() => expect(rowIds()).toContain("grouping:group by community"));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await settle();
    expect(runQueryCommand).not.toHaveBeenCalled();

    fireEvent.click(rowElement("grouping:group by community"));
    await waitFor(() => expect(groupingCalls()).toHaveLength(1));
    expect(groupingCalls()[0]).toMatchObject({ spec: { keys: [{ kind: "field", field: "community" }] } });
  });

  it("`group by components` and `group by k-core` run (#126)", async () => {
    renderAt("group by components");
    await waitFor(() => expect(selectedRowId()).toBe("grouping:group by components"));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(groupingCalls()).toHaveLength(1));
    expect(groupingCalls()[0]).toEqual({
      family: "grouping",
      kind: "add",
      spec: { keys: [{ kind: "algorithm", algorithm: "components" }] },
    });
    cleanup();

    renderAt("group by k-core");
    await waitFor(() => expect(selectedRowId()).toBe("grouping:group by k-core"));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(groupingCalls()).toHaveLength(2));
    expect(groupingCalls()[1]).toMatchObject({ spec: { keys: [{ kind: "algorithm", algorithm: "k-core" }] } });
  });

  it("never sends group by … to the entity search, and shows no false warning", async () => {
    renderAt("group by folder");
    await waitFor(() => expect(selectedRowId()).toBe("grouping:group by folder"));
    await settle();
    expect(searchEntities).not.toHaveBeenCalled();
    expect(screen.queryByText(/no file paths/)).toBeNull();
    expect(screen.queryByText(/Can't run yet/)).toBeNull();
  });

  it("still searches for a name that only starts with the word", async () => {
    renderAt("Group of Seven");
    await settle();
    expect(searchEntities).toHaveBeenCalled();
    expect(searchEntities.mock.calls.at(-1)?.[0]).toMatchObject({ query: "Group of Seven" });
    expect(rowIds().some((id) => id?.startsWith("grouping:"))).toBe(false);
  });
});

describe("the palette's Group rows (#124)", () => {
  beforeEach(async () => {
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Wikidata", "wikidata");
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useNamedQueryStore.getState().clear();
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    connectorRegistry.register(stubWikidata());
    runQueryCommand.mockClear();
  });

  afterEach(() => {
    cleanup();
    useNamedQueryStore.getState().clear();
  });

  const docs = () => {
    const outline = getActiveGroupings(useGraphStore.getState().brain, useNamedQueryStore.getState().queries).outline!;
    return commandGroupsOf(outline).find((group) => group.name === "docs")!;
  };

  it("`hide docs` leads with the Group's row, and Enter runs the Group's hide", async () => {
    renderAt("hide docs");
    const group = docs();
    await waitFor(() => expect(selectedRowId()).toBe(`group-hide:${group.groupingQueryId}:${group.groupId}`));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(groupingCalls()).toHaveLength(1));
    expect(groupingCalls()[0]).toEqual(groupHideCommand(group, true));
  });

  it("`highlight group:` lists the Groups to pick from, and a bare Enter runs none", async () => {
    renderAt("highlight group:");
    await waitFor(() => expect(rowIds()).toContain(`group-highlight:${docs().groupingQueryId}:${docs().groupId}`));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await settle();
    expect(runQueryCommand).not.toHaveBeenCalled();
    // The composer under the input reads the same Groups: no false "nothing is grouped".
    expect(screen.queryByText(/Nothing is grouped yet/)).toBeNull();
  });

  it("says in plain words that no Group has the name", async () => {
    renderAt("hide group:nope");
    await waitFor(() => expect(screen.getAllByText(/No Group is named "nope"/).length).toBeGreaterThan(0));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await settle();
    expect(runQueryCommand).not.toHaveBeenCalled();
  });
});
