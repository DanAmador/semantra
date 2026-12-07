// @vitest-environment jsdom
// Ticket 120: `order by <field>` in the palette. It offers the fields that have values, a field
// with none answers in words, a close guess never runs on a bare Enter, and Enter makes the
// Timeline with no planner, opens the Panel, and Undo takes it away.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { runQueryCommand } = vi.hoisted(() => ({ runQueryCommand: vi.fn() }));
vi.mock("@/entities/query/command/runQueryCommand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/entities/query/command/runQueryCommand")>();
  runQueryCommand.mockImplementation(actual.runQueryCommand);
  return { runQueryCommand };
});
const { openPanel } = vi.hoisted(() => ({ openPanel: vi.fn() }));
vi.mock("@/features/scene/dock/panelCommands", () => ({ openPanel }));

import { CommandPaletteContent } from "./CommandPalette";
import { useCommandPaletteStore } from "./commandPaletteStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { __resetQueryHistoryForTest, undo } from "@/features/interaction/state/queryHistoryStore";
import { installCommandPaletteDom } from "@/shared/test/commandPaletteDom";

installCommandPaletteDom();

// A vault: notes with a created time and a status, images with a created time only.
const SCENE = {
  nodes: [
    { id: "a", label: "A", type: "note", properties: { created: 1, status: "draft" } },
    { id: "b", label: "B", type: "note", properties: { created: 2, status: "done" } },
    { id: "c", label: "C", type: "note", properties: { created: 3, status: "draft" } },
    { id: "d", label: "D", type: "image", properties: { created: 4 } },
  ],
  links: [],
};

const Harness = ({ initialQuery }: { initialQuery: string }) => {
  const [query, setQuery] = useState(initialQuery);
  return <CommandPaletteContent sourceId="wd-1" query={query} setQuery={setQuery} />;
};

const textarea = () => screen.getByLabelText("Query composer") as HTMLTextAreaElement;
const rowIds = () => Array.from(document.querySelectorAll("[cmdk-item]")).map((row) => row.getAttribute("data-value"));
const selectedRowId = () => document.querySelector('[cmdk-item][aria-selected="true"]')?.getAttribute("data-value") ?? null;

const renderAt = (text: string) => {
  render(<Harness initialQuery={text} />);
  const element = textarea();
  act(() => element.focus());
  element.setSelectionRange(text.length, text.length);
  fireEvent.select(element);
};

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 700)));

describe("the palette's order by row (ticket 120)", () => {
  beforeEach(async () => {
    useSceneDataSourceStore.getState().clearAll();
    useSceneDataSourceStore.getState().attachSource("wd-1", "Vault", "imported");
    const brain = createGraphologyBrain();
    await brain.ingest(SCENE);
    useGraphStore.setState({ brain });
    useOntologySchemaStore.setState({ nodeTags: new Set(["note", "image"]) });
    useSequenceStore.getState().clear();
    useNamedQueryStore.getState().clear();
    __resetQueryHistoryForTest();
    useCommandPaletteStore.setState({ phase: { kind: "browse" } });
    runQueryCommand.mockClear();
    openPanel.mockClear();
  });

  afterEach(() => {
    cleanup();
    useOntologySchemaStore.setState({ nodeTags: new Set() });
  });

  it("`order by created` leads with its row, and Enter makes the Timeline and opens the Panel", async () => {
    renderAt("order by created");
    await waitFor(() => expect(selectedRowId()).toBe("order:order by created"));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(useSequenceStore.getState().sequences).toHaveLength(1));
    expect(runQueryCommand.mock.calls[0]![0]).toEqual({ family: "structural", kind: "orderBy", field: "created" });
    const [timeline] = useSequenceStore.getState().sequences;
    expect(timeline!.blocks).toHaveLength(4);
    expect(openPanel).toHaveBeenCalledWith("timeline", { unfold: false });
  });

  it("Undo removes the Timeline", async () => {
    renderAt("order by created");
    await waitFor(() => expect(selectedRowId()).toBe("order:order by created"));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(useSequenceStore.getState().sequences).toHaveLength(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    await act(async () => {
      expect(await undo()).toBe(true);
    });
    expect(useSequenceStore.getState().sequences).toEqual([]);
    expect(useNamedQueryStore.getState().queries).toEqual([]);
  });

  it("`order notes by status` keeps to the notes", async () => {
    renderAt("order notes by status");
    await waitFor(() => expect(selectedRowId()).toBe("order:order note by status"));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await waitFor(() => expect(useSequenceStore.getState().sequences).toHaveLength(1));
    expect(runQueryCommand.mock.calls[0]![0]).toMatchObject({ field: "status", nodeKind: "note" });
    expect(useSequenceStore.getState().sequences[0]!.blocks).toHaveLength(2);
  });

  it("offers the fields that have values after `order by`, and a bare Enter runs none of them", async () => {
    renderAt("order by ");
    await waitFor(() => expect(rowIds()).toEqual(expect.arrayContaining(["order:order by created", "order:order by status"])));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await settle();
    expect(runQueryCommand).not.toHaveBeenCalled();
  });

  it("a field with no values answers in words and runs nothing", async () => {
    renderAt("order by colour");
    await waitFor(() => expect(screen.getAllByText(/No field called "colour" has a value/).length).toBeGreaterThan(0));
    fireEvent.keyDown(textarea(), { key: "Enter" });
    await settle();
    expect(runQueryCommand).not.toHaveBeenCalled();
    expect(useSequenceStore.getState().sequences).toEqual([]);
  });
});
