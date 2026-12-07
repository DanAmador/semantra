// @vitest-environment jsdom
import { GRAPHIFY_READY_MAPPING, type ReadyMapping } from "@semantra/core";
import { act, cleanup, fireEvent, render as renderBare, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn() }),
}));

import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { getImportedDataset, useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { deleteReadyMapping, useSavedMappingsStore } from "@/entities/query/lib/importedConnector/savedMappings";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { DatasetsFaces } from "@/features/datasets/drawer/__fixtures__/DatasetsFaces";
import { DATASETS_BUTTON_ID, useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { correctionCount, resetMappingOf } from "@/features/datasets/model/datasetCorrections";
import { importGraphFile } from "@/features/datasets/model/importGraph";
import { rereadImportedDataset } from "@/features/datasets/model/rereadDataset";
import { useSceneSessionStore } from "@/features/scene/state/sceneSessionStore";
import { useSceneObstructionsStore } from "@/features/shell/obstructions/sceneObstructions";
import { queryClient } from "@/shared/api/queryClient";

/**
 * Your mappings can be listed, opened, renamed and deleted (#196): in the Connector library's
 * Your mappings group, each opens in the drawer's pane with its sentences and Blueprint preview,
 * and the pane renames it in a dialog and deletes it after asking. A Dataset read with one that
 * was deleted since still opens, and says so.
 */

const render = (ui: ReactElement) => renderBare(ui, { wrapper: MemoryRouter });

/** A file of Graphify's shape: one of Your mappings made on it reads it before Graphify does. */
const graphifyText = (prefix: string) =>
  JSON.stringify({
    nodes: [
      { id: `${prefix}a`, label: "Alpha", file_type: "code", community: 0, community_name: "Core" },
      { id: `${prefix}b`, label: "Beta", file_type: "code", community: 0, community_name: "Core" },
    ],
    links: [{ source: `${prefix}a`, target: `${prefix}b`, relation: "calls", confidence: "EXTRACTED" }],
  });

/** Two kinds and two relations: read as the data suggests, it differs from Graphify's reading. */
const THREE_NODES = JSON.stringify({
  nodes: [
    { id: "a", label: "Alpha", file_type: "code", community: 0, community_name: "Core" },
    { id: "b", label: "Beta", file_type: "code", community: 0, community_name: "Core" },
    { id: "c", label: "Gamma", file_type: "document", community: 1, community_name: "Docs" },
  ],
  links: [
    { source: "a", target: "b", relation: "calls", confidence: "EXTRACTED" },
    { source: "c", target: "a", relation: "references", confidence: "INFERRED" },
  ],
});

const MINE: ReadyMapping = { ...GRAPHIFY_READY_MAPPING, id: "saved:mine", name: "My reading" };
const OLDER: ReadyMapping = { ...GRAPHIFY_READY_MAPPING, id: "saved:older", name: "Older reading" };

const realMatchMedia = window.matchMedia;
/** Phone width or not, as `useIsPhone` reads it. */
const setPhone = (phone: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: phone && query.includes("max-width"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  useSavedMappingsStore.getState().replaceAll([MINE, OLDER]);
  queryClient.clear();
  useSceneSessionStore.getState().showScene();
  useCommandPaletteStore.getState().close();
  useDatasetsDrawerStore.setState({
    open: false,
    face: "scene",
    openedSourceId: null,
    openedEntryId: null,
    libraryPaneDismissed: false,
    markedSourceIds: [],
    picks: 0,
  });
  useSceneObstructionsStore.getState().setObstructions(null);
});

afterEach(() => {
  cleanup();
  window.matchMedia = realMatchMedia;
  vi.restoreAllMocks();
});

/**
 * The Datasets faces as the Scene has them: beside the top bar's Datasets button. A dialog opened
 * from inside a face must give focus back inside it, never to that button, so it is there to take
 * focus if nothing stops it.
 */
const DrawerInScene = () => (
  <>
    <button type="button" id={DATASETS_BUTTON_ID}>
      Datasets button
    </button>
    <DatasetsFaces />
  </>
);

const drawer = () => screen.getByRole("region", { name: "Datasets" });
/** Show a face, as the Panels menu or the face's own link does. */
const pickTab = (name: RegExp) =>
  act(() => (name.test("Library") ? useDatasetsDrawerStore.getState().showLibrary() : useDatasetsDrawerStore.getState().setFace("scene")));
const openLibrary = () => {
  act(() => useDatasetsDrawerStore.getState().setOpen(true));
  pickTab(/^Library/);
};
const yourMappings = () => drawer().querySelector('[data-library-group="mine"]') as HTMLElement;
const mappingNames = () => within(yourMappings()).queryAllByRole("button").map((button) => button.textContent);
const pick = (name: string) => fireEvent.click(within(drawer()).getByRole("button", { name }));
const entryPane = (name: string) => screen.getByRole("region", { name: `${name}, in the Connector library` });

/** A Graphify-shaped file dropped on the Scene: read with the first of Your mappings that fits. */
const importWithMine = async (name = "graph.json") => {
  const imported = await importGraphFile({ name, text: graphifyText(name) });
  expect(getImportedDataset(imported.sourceId)?.readWith).toEqual({ id: MINE.id, name: "My reading" });
  return imported;
};

/**
 * Focus ends on Your mappings, and stays there once the dialog's own close is done: Radix gives
 * focus back a tick after the dialog unmounts.
 */
const expectFocusOnYourMappings = async () => {
  await waitFor(() => expect(document.activeElement).toBe(yourMappings()));
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  expect(document.activeElement).toBe(yourMappings());
};

/** Ask to delete the open mapping, and say yes. */
const deleteOpenMapping = (pane: HTMLElement) => {
  fireEvent.click(within(pane).getByRole("button", { name: "Delete" }));
  const confirm = screen.getByRole("alertdialog");
  fireEvent.click(within(confirm).getByRole("button", { name: "Delete mapping" }));
};

describe("Your mappings in the library (#196)", () => {
  it("opens one with its sentences and Blueprint preview, and offers to rename and delete it there", () => {
    render(<DrawerInScene />);
    openLibrary();
    expect(mappingNames()).toEqual(["My reading", "Older reading"]);
    pick("My reading");
    const pane = entryPane("My reading");
    expect(pane.querySelector("[data-blueprint-preview]")).not.toBeNull();
    expect((pane.querySelector("[data-entry-sentences]") as HTMLDetailsElement).open).toBe(true);
    expect(within(pane).getByRole("button", { name: "Rename" })).toBeTruthy();
    expect(within(pane).getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  it("offers neither on a Connector: only Your mappings are renamed and deleted", () => {
    render(<DrawerInScene />);
    openLibrary();
    pick("Graphify");
    expect(within(entryPane("Graphify")).queryByRole("button", { name: "Rename" })).toBeNull();
    expect(within(entryPane("Graphify")).queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("renames one in a dialog: the list, the pane and a Dataset read with it take the new name, and focus goes back to Rename", async () => {
    await importWithMine();
    render(<DrawerInScene />);
    openLibrary();
    pick("My reading");
    const rename = within(entryPane("My reading")).getByRole("button", { name: "Rename" });
    rename.focus();
    fireEvent.click(rename);

    const dialog = screen.getByRole("dialog", { name: "Rename mapping" });
    expect(within(dialog).getByText("Datasets read with it show the new name. Nothing is read again.")).toBeTruthy();
    const field = within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    expect(field.value).toBe("My reading");
    // A blank name cannot be given.
    fireEvent.change(field, { target: { value: "  " } });
    expect((within(dialog).getByRole("button", { name: "Rename mapping" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "Code map" } });
    await act(async () => {
      fireEvent.submit(field.closest("form")!);
    });

    expect(screen.queryByRole("dialog", { name: "Rename mapping" })).toBeNull();
    expect(useSavedMappingsStore.getState().saved.map((ready) => ready.name)).toEqual(["Code map", "Older reading"]);
    const pane = entryPane("Code map");
    await waitFor(() => expect(document.activeElement).toBe(within(pane).getByRole("button", { name: "Rename" })));
    // The pane is in the list's place (a Panel's pane is a push): back to the list, which has the new name.
    fireEvent.click(within(pane).getByRole("button", { name: /^Back to / }));
    expect(mappingNames()).toEqual(["Code map", "Older reading"]);

    // Nothing is read again: the Dataset says what read it by the name it has now.
    pickTab(/^In the Scene/);
    expect(within(drawer()).getByText("Read with Code map · 1 file · 2 nodes")).toBeTruthy();
  });

  // #196 review: two of Your mappings with one name could not be told apart in the list, on a row or in a question.
  it("refuses a name another of Your mappings has, in plain words, whatever its case and spaces", async () => {
    render(<DrawerInScene />);
    openLibrary();
    pick("My reading");
    fireEvent.click(within(entryPane("My reading")).getByRole("button", { name: "Rename" }));
    const dialog = screen.getByRole("dialog", { name: "Rename mapping" });
    const field = within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    const submit = within(dialog).getByRole("button", { name: "Rename mapping" }) as HTMLButtonElement;

    fireEvent.change(field, { target: { value: "  older   READING " } });
    expect(within(dialog).getByText("You have a mapping with this name.")).toBeTruthy();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(submit.disabled).toBe(true);
    await act(async () => {
      fireEvent.submit(field.closest("form")!);
    });
    expect(useSavedMappingsStore.getState().saved.map((ready) => ready.name)).toEqual(["My reading", "Older reading"]);
    expect(screen.getByRole("dialog", { name: "Rename mapping" })).toBeTruthy();

    // Its own name in other letters is its own.
    fireEvent.change(field, { target: { value: "MY READING" } });
    expect(within(dialog).queryByText("You have a mapping with this name.")).toBeNull();
    expect(submit.disabled).toBe(false);
  });

  it("asks before deleting one, naming the Datasets in the Scene read with it; Keep it changes nothing and gives focus back", async () => {
    await importWithMine();
    render(<DrawerInScene />);
    openLibrary();
    pick("My reading");
    const remove = within(entryPane("My reading")).getByRole("button", { name: "Delete" });
    remove.focus();
    fireEvent.click(remove);

    const confirm = screen.getByRole("alertdialog", { name: "Delete “My reading”?" });
    expect(confirm.textContent).toContain("The next drop of this shape is no longer read with it. It can't be brought back.");
    expect(confirm.textContent).toContain(
      "1 Dataset in the Scene was read with it: graph. It stays as it was read, and says its mapping no longer exists.",
    );
    fireEvent.click(within(confirm).getByRole("button", { name: "Keep it" }));

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(useSavedMappingsStore.getState().saved).toEqual([MINE, OLDER]);
    await waitFor(() => expect(document.activeElement).toBe(within(entryPane("My reading")).getByRole("button", { name: "Delete" })));
  });

  it("says when no Dataset in the Scene was read with the one it asks about", () => {
    render(<DrawerInScene />);
    openLibrary();
    pick("Older reading");
    fireEvent.click(within(entryPane("Older reading")).getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("alertdialog", { name: "Delete “Older reading”?" }).textContent).toContain(
      "No Dataset in the Scene was read with it.",
    );
  });

  it("deletes one once asked: it leaves the list and this browser's mappings, and focus goes to Your mappings", async () => {
    render(<DrawerInScene />);
    openLibrary();
    pick("My reading");
    deleteOpenMapping(entryPane("My reading"));

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(useSavedMappingsStore.getState().saved).toEqual([OLDER]);
    expect(mappingNames()).toEqual(["Older reading"]);
    expect(screen.queryByRole("region", { name: "My reading, in the Connector library" })).toBeNull();
    await expectFocusOnYourMappings();
  });

  it("on a phone, goes back from the pane in the drawer's place to the list, focus on Your mappings", async () => {
    setPhone(true);
    render(<DrawerInScene />);
    openLibrary();
    pick("My reading");
    deleteOpenMapping(screen.getByRole("region", { name: "My reading, in the Connector library" }));

    expect(useSavedMappingsStore.getState().saved).toEqual([OLDER]);
    expect(mappingNames()).toEqual(["Older reading"]);
    await expectFocusOnYourMappings();
  });

  it("no longer tries a deleted mapping on the next drop", async () => {
    await importWithMine("first.json");
    render(<DrawerInScene />);
    openLibrary();
    pick("My reading");
    deleteOpenMapping(entryPane("My reading"));
    // The older one fits the same shape: deleted too, nothing of Yours is left to try.
    pick("Older reading");
    deleteOpenMapping(entryPane("Older reading"));
    expect(useSavedMappingsStore.getState().saved).toEqual([]);

    const next = await importGraphFile({ name: "second.json", text: graphifyText("second") });
    expect(getImportedDataset(next.sourceId)?.readWith).toEqual({ id: GRAPHIFY_READY_MAPPING.id, name: "Graphify" });
  });
});

describe("a Dataset read with a mapping deleted since (#196)", () => {
  it("still opens, and says it was read with a mapping that no longer exists", async () => {
    const imported = await importWithMine();
    render(<DrawerInScene />);
    openLibrary();
    pick("My reading");
    deleteOpenMapping(entryPane("My reading"));

    pickTab(/^In the Scene/);
    // Its row says so in a few words, and it stays as it was read.
    expect(within(drawer()).getByText("Its mapping was deleted · 1 file · 2 nodes")).toBeTruthy();
    expect(getImportedDataset(imported.sourceId)?.readWith).toEqual({ id: MINE.id, name: "My reading" });

    // It opens, and says what read it, by the name it had.
    fireEvent.click(within(drawer()).getByRole("button", { name: /^graph / }));
    const pane = screen.getByRole("region", { name: "graph, in the Scene" });
    const reader = pane.querySelector("[data-read-with]") as HTMLElement;
    expect(reader.getAttribute("data-read-with")).toBe("gone");
    expect(reader.textContent).toContain("Read with a mapping that no longer exists: “My reading”.");
    // There is nothing in the library to go to; it can still be read fresh.
    expect(within(reader).queryByRole("button", { name: "See it in the library" })).toBeNull();
    expect(within(reader).getByRole("button", { name: "Read fresh" })).toBeTruthy();
    // Its sentences still open, with the way to save them as a mapping again.
    expect(pane.querySelector('[data-mapping-panel="drawer"]')).not.toBeNull();
    expect(within(pane).getByRole("button", { name: "Save as your mapping" })).toBeTruthy();
  });

  // #196 review: with the mapping gone, its whole reading was counted as the person's corrections:
  // Reset offered, Reset reading it as the data suggests, and a false "corrections are gone".
  it("keeps the reading it had: nothing counts as corrected, and Reset goes back to it as it was read", async () => {
    const imported = await importGraphFile({ name: "three.json", text: THREE_NODES });
    const dataset = getImportedDataset(imported.sourceId)!;
    expect(dataset.readWith?.id).toBe(MINE.id);
    const baseline = resetMappingOf(dataset.files, MINE.id);
    expect(correctionCount(dataset)).toBe(0);

    await act(async () => {
      await deleteReadyMapping(MINE.id);
      await deleteReadyMapping(OLDER.id);
    });
    expect(correctionCount(getImportedDataset(dataset.id)!)).toBe(0);
    expect(resetMappingOf(dataset.files, MINE.id)).toEqual(baseline);

    // Its pane offers no Reset: there is nothing to undo.
    render(<DrawerInScene />);
    act(() => useDatasetsDrawerStore.getState().openDataset(dataset.id));
    const pane = screen.getByRole("region", { name: "three, in the Scene" });
    expect(pane.querySelector('[data-mapping-panel="drawer"]')).not.toBeNull();
    expect(within(pane).queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("drops none it never had when another Connector reads it", async () => {
    const imported = await importGraphFile({ name: "three.json", text: THREE_NODES });
    const dataset = getImportedDataset(imported.sourceId)!;
    await act(async () => {
      await deleteReadyMapping(MINE.id);
      await deleteReadyMapping(OLDER.id);
    });
    // Read with Graphify from its entry: there were no corrections, so none are dropped.
    expect(await rereadImportedDataset(dataset.id, { readWith: GRAPHIFY_READY_MAPPING.id })).toEqual({ ok: true });
  });

  it("counts the corrections the person made as they were, before the delete and after it", async () => {
    const imported = await importGraphFile({ name: "three.json", text: THREE_NODES });
    const read = getImportedDataset(imported.sourceId)!;
    const { readings } = read.fileMapping;
    // One correction: the kind `code` renamed.
    await rereadImportedDataset(read.id, {
      mapping: { ...read.fileMapping, readings: { ...readings, kinds: [...readings.kinds, { kind: "code", rename: "Source", roles: {} }] } },
    });
    const corrected = getImportedDataset(read.id)!;
    const before = correctionCount(corrected);
    expect(before).toBeGreaterThan(0);

    await act(async () => {
      await deleteReadyMapping(MINE.id);
      await deleteReadyMapping(OLDER.id);
    });
    expect(correctionCount(getImportedDataset(read.id)!)).toBe(before);
  });

  it("names it by the last name it had: one renamed and then deleted", async () => {
    const imported = await importWithMine();
    render(<DrawerInScene />);
    openLibrary();
    pick("My reading");
    fireEvent.click(within(entryPane("My reading")).getByRole("button", { name: "Rename" }));
    const field = within(screen.getByRole("dialog", { name: "Rename mapping" })).getByRole("textbox", { name: "Name" });
    fireEvent.change(field, { target: { value: "Code map" } });
    await act(async () => {
      fireEvent.submit(field.closest("form")!);
    });
    // The Dataset's own record of what read it takes the new name: nothing is read again.
    expect(getImportedDataset(imported.sourceId)?.readWith).toEqual({ id: MINE.id, name: "Code map" });
    deleteOpenMapping(entryPane("Code map"));

    pickTab(/^In the Scene/);
    fireEvent.click(within(drawer()).getByRole("button", { name: /^graph / }));
    const reader = screen.getByRole("region", { name: "graph, in the Scene" }).querySelector("[data-read-with]") as HTMLElement;
    expect(reader.textContent).toContain("Read with a mapping that no longer exists: “Code map”.");
  });
});
