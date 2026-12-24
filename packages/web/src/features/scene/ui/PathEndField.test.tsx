// @vitest-environment jsdom
import { readObsidianIndex, type IndexedNote } from "@semantra/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PathModeBanner } from "./PathModeBanner";

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { dispatchSceneShortcuts } from "@/features/interaction/adapters/sceneShortcuts";
import { PathGestureHandler } from "@/features/interaction/handlers/PathGestureHandler";
import { togglePathLabels } from "@/features/interaction/lib/pathLabels";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { importVaultBundle } from "@/features/obsidian-connector/obsidianDataset";
import { evaluateTraversal } from "@/features/scene/derivation/evaluateTraversal";
import { queryClient } from "@/shared/api/queryClient";
import { setHost } from "@/shared/host/currentHost";
import { browserHost } from "@/shared/host/browserHost";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const note = (path: string, text: string, refs: string[] = []): IndexedNote => ({
  path,
  text,
  modified: 1,
  size: text.length,
  refs: refs.map((target) => ({ kind: "link" as const, target })),
  tags: [],
});

const NOTES = [
  note("Lisbon.md", "# Lisbon\n[[Porto]]", ["Porto.md"]),
  note("Porto.md", "# Porto\n[[Kyoto]]", ["Kyoto.md"]),
  note("Kyoto.md", "# Kyoto"),
  note("2026-01-01.md", "# Packing list"),
];

const idOf = (path: string): string => {
  const { graph } = useGraphStore.getState().brain;
  let found = "";
  graph.forEachNode((id, attrs) => {
    if (attrs.properties?.externalId === path) found = id;
  });
  return found;
};

let undoHost = () => {};

beforeEach(async () => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
  undoHost = setHost({ ...browserHost, preferredLayout: "thin" });
  await importVaultBundle(readObsidianIndex({ name: "Vault", notes: NOTES }));
  await vi.waitFor(() => expect(useGraphStore.getState().brain.graph.order).toBeGreaterThanOrEqual(NOTES.length));
});

afterEach(() => {
  cleanup();
  useInteractivePathStore.getState().reset();
  undoHost();
  vi.clearAllMocks();
});

const arm = () => {
  render(<PathModeBanner />);
  act(() => useInteractivePathStore.getState().activate(idOf("Lisbon.md")));
  return screen.getByLabelText("End note of the path") as HTMLInputElement;
};

const paths = () => useNamedQueryStore.getState().queries.filter((query) => query.label?.startsWith("Path:"));

describe("typing a path's end in Obsidian (321)", () => {
  it("shows one focused field and takes the first suggestion on Enter", () => {
    const field = arm();
    expect(document.activeElement).toBe(field);
    expect(screen.queryByText(/pick an end node/)).toBeNull();

    fireEvent.change(field, { target: { value: "kyo" } });
    expect(screen.getByRole("option").textContent).toContain("Kyoto");
    fireEvent.keyDown(field, { key: "Enter" });

    expect(paths().map((query) => query.label)).toEqual(["Path: Lisbon → Kyoto"]);
    expect(useInteractivePathStore.getState().isActive).toBe(false);
    expect(useSelectionStore.getState().nodes.has(idOf("Kyoto.md"))).toBe(true);
  });

  it("names every note on the found path, the ones in between too", () => {
    const field = arm();
    fireEvent.change(field, { target: { value: "Kyoto" } });
    fireEvent.keyDown(field, { key: "Enter" });
    const { queries } = useNamedQueryStore.getState();
    const path = paths()[0]!;
    const labels = selectActionBindings(queries).filter((binding) => binding.queryId === path.id && binding.action === "label");
    const named = () => evaluateTraversal(useGraphStore.getState().brain, labels, queries).labeledNodeIds;
    expect(named()).toEqual(new Set([idOf("Lisbon.md"), idOf("Porto.md"), idOf("Kyoto.md")]));
    // Outside Obsidian a path still names its two ends only.
    undoHost();
    expect(named()).toEqual(new Set([idOf("Lisbon.md"), idOf("Kyoto.md")]));
  });

  it("finds a note by its file's name too, and never offers the start", () => {
    const field = arm();
    fireEvent.change(field, { target: { value: "2026-01" } });
    expect(screen.getByRole("option").textContent).toContain("Packing list");
    fireEvent.change(field, { target: { value: "Lisbon" } });
    expect(screen.queryByRole("option")).toBeNull();
    expect(screen.getByText("No note by that name")).toBeTruthy();
  });

  it("moves between suggestions with the arrows", () => {
    const field = arm();
    fireEvent.change(field, { target: { value: "o" } });
    const names = screen.getAllByRole("option").map((option) => option.textContent);
    expect(names.length).toBeGreaterThan(1);
    fireEvent.keyDown(field, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]!.getAttribute("aria-selected")).toBe("true");
  });

  it("rests the Scene's shortcuts and keeps the second message away", () => {
    arm();
    const before = useSelectionStore.getState().nodes;
    for (const key of ["t", "g", "/", "?", "h"]) {
      const event = new KeyboardEvent("keydown", { key, cancelable: true });
      dispatchSceneShortcuts(event, "engine-intent");
      dispatchSceneShortcuts(event, "dom-action");
      expect(event.defaultPrevented).toBe(false);
    }
    togglePathLabels();
    expect(toast).not.toHaveBeenCalled();
    expect(useSelectionStore.getState().nodes).toBe(before);
  });

  it("keeps waiting on a click on empty space, and still ends on a clicked dot", () => {
    arm();
    const handler = new PathGestureHandler(() => true);
    act(() => void handler.handle({ type: "clear", target: { type: "canvas", id: null }, source: "pointer" } as never));
    expect(useInteractivePathStore.getState().isActive).toBe(true);
    act(() => void handler.handle({ type: "selectEnd", target: { type: "node", id: idOf("Porto.md") } } as never));
    expect(paths().map((query) => query.label)).toEqual(["Path: Lisbon → Porto"]);
  });

  it("leaves the web app outside Obsidian as it was", () => {
    undoHost();
    render(<PathModeBanner />);
    act(() => useInteractivePathStore.getState().activate(idOf("Lisbon.md")));
    expect(screen.getByText(/pick an end node/)).toBeTruthy();
    expect(screen.queryByLabelText("End note of the path")).toBeNull();
  });
});
