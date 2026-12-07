// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SCENE_SHORTCUTS,
  isShortcutInputTarget,
  useShortcutHints,
} from "./sceneShortcuts";
import { useKeyboardAdapter } from "./useKeyboardAdapter";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useCommandPaletteStore } from "@/features/command-palette/commandPaletteStore";
import { useDatasetsDrawerStore } from "@/features/datasets/drawer/datasetsDrawerStore";
import { useLensStore } from "@/features/datasets/lens/lensStore";
import { expandNodesBatched } from "@/features/interaction/lib/expandNodes";
import {
  fitAllNow,
  frameSelectionOrFitAll,
} from "@/features/interaction/lib/frameSelectionOrFitAll";
import { collapseAll, expandOneLayer } from "@/features/interaction/lib/groupFold";
import { hideSelectedNodes } from "@/features/interaction/lib/hideSelection";
import { togglePathLabels } from "@/features/interaction/lib/pathLabels";
import { goToAdjacentBlock } from "@/features/interaction/lib/timelineNavigation";
import { changeWalkDepth, toggleWalkHideRest, walkSelectionInDirection } from "@/features/interaction/lib/walkSelection";
import { useCheatsheetStore } from "@/features/interaction/state/cheatsheetStore";
import { useDirectedWalkStore } from "@/features/interaction/state/directedWalkStore";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { redo, undo } from "@/features/interaction/state/queryHistoryStore";
import { selectNode } from "@/features/interaction/state/selectionActions";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { usePhoneSheetStore } from "@/features/scene/dock/phone/phoneSheetStore";
import { useSceneCommandPaletteShortcut } from "@/features/scene/hooks/useSceneCommandPaletteShortcut";
import { toggleGrouping } from "@/features/shell/toolbar/groupToggle";

vi.mock("@/features/interaction/lib/expandNodes", () => ({
  expandNodesBatched: vi.fn(),
}));
vi.mock("@/features/interaction/lib/groupFold", () => ({
  collapseAll: vi.fn(),
  expandOneLayer: vi.fn(),
}));
vi.mock("@/features/interaction/lib/hideSelection", () => ({
  hideSelectedNodes: vi.fn(),
}));
vi.mock("@/features/interaction/lib/timelineNavigation", () => ({
  goToAdjacentBlock: vi.fn(),
}));
vi.mock("@/features/interaction/lib/pathLabels", () => ({
  togglePathLabels: vi.fn(),
}));
vi.mock("@/features/interaction/lib/frameSelectionOrFitAll", () => ({
  frameSelectionOrFitAll: vi.fn(),
  fitAllNow: vi.fn(),
}));
vi.mock("@/features/interaction/lib/walkSelection", () => ({
  walkSelectionInDirection: vi.fn(),
  changeWalkDepth: vi.fn(),
  toggleWalkHideRest: vi.fn(),
}));
vi.mock("@/features/interaction/state/queryHistoryStore", () => ({
  undo: vi.fn(),
  redo: vi.fn(),
}));
vi.mock("@/features/shell/toolbar/groupToggle", () => ({
  toggleGrouping: vi.fn(),
}));

const KeyboardAdapterHarness = () => {
  useKeyboardAdapter();
  return null;
};

const CommandPaletteShortcutHarness = () => {
  useSceneCommandPaletteShortcut();
  return null;
};

const BothHarness = () => {
  useKeyboardAdapter();
  useSceneCommandPaletteShortcut();
  return null;
};

const dispatchKeydown = (
  target: EventTarget,
  init: KeyboardEventInit,
): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};

describe("SCENE_SHORTCUTS table", () => {
  afterEach(() => {
    cleanup();
    useCommandPaletteStore.setState({
      isOpen: false,
      query: "",
      mode: null,
      pathSeed: null,
    });
  });

  it("declares Escape as the first row, scoped as an engine intent", () => {
    expect(SCENE_SHORTCUTS[0]).toMatchObject({
      keys: "Escape",
      scope: "engine-intent",
    });
  });

  it("exposes the table via useShortcutHints for a future hints UI", () => {
    expect(useShortcutHints()).toBe(SCENE_SHORTCUTS);
  });

  it("Escape dispatches a clear intent through the interaction hub", () => {
    const dispatchSpy = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    render(<KeyboardAdapterHarness />);

    dispatchKeydown(document, { key: "Escape" });

    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    const [, intent] = dispatchSpy.mock.calls[0];
    expect(intent).toMatchObject({
      type: "clear",
      target: { type: "canvas", id: null },
      source: "keyboard",
    });
    dispatchSpy.mockRestore();
  });

  it("Cmd+K opens (toggles) the command palette", () => {
    render(<CommandPaletteShortcutHarness />);
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);

    dispatchKeydown(window, { key: "k", metaKey: true });

    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  it("Ctrl+K also toggles the command palette", () => {
    render(<CommandPaletteShortcutHarness />);

    dispatchKeydown(window, { key: "k", ctrlKey: true });

    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  // Ticket 071, fix round 1: every entry but a global chord marked `inEditable` (Cmd-K alone).
  it("ignores keystrokes originating inside an <input> for every table entry but Cmd-K", () => {
    const dispatchSpy = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    render(<BothHarness />);

    const input = document.createElement("input");
    document.body.appendChild(input);

    dispatchKeydown(input, { key: "Escape" });
    dispatchKeydown(input, { key: "/" });
    dispatchKeydown(input, { key: "?" });

    expect(dispatchSpy).not.toHaveBeenCalled();
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    expect(SCENE_SHORTCUTS.filter((row) => row.inEditable).map((row) => row.id)).toEqual(["toggle-command-palette"]);

    document.body.removeChild(input);
    dispatchSpy.mockRestore();
  });

  it("treats a contenteditable target as an input surface (guard preserved)", () => {
    // jsdom doesn't implement the `contentEditable` setter/attribute
    // reflection, so we assert on the guard directly rather than via a
    // dispatched event (tagName-based guards above cover the DOM path).
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });

    expect(isShortcutInputTarget(editable)).toBe(true);
  });

  it("leaves Escape to a dialog it was pressed in, such as the non-modal Datasets drawer", () => {
    const dispatchSpy = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    render(<KeyboardAdapterHarness />);

    // Non-modal: no `data-state="open"`, so only the key's own target tells.
    const drawer = document.createElement("section");
    drawer.setAttribute("role", "dialog");
    const control = document.createElement("button");
    drawer.appendChild(control);
    document.body.appendChild(drawer);

    const inside = dispatchKeydown(control, { key: "Escape" });
    expect(dispatchSpy).not.toHaveBeenCalled();
    expect(inside.defaultPrevented).toBe(false);

    // Everywhere else, Escape still clears the selection.
    dispatchKeydown(document.body, { key: "Escape" });
    expect(dispatchSpy).toHaveBeenCalledTimes(1);

    document.body.removeChild(drawer);
    dispatchSpy.mockRestore();
  });

  // R12, §10 (controller ruling, F3): on a desktop Escape on the Scene closes no docked Panel.
  it("closes no docked Panel on a desktop: Escape clears the Scene, the Datasets Panel stays", () => {
    const dispatchSpy = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    render(<KeyboardAdapterHarness />);
    useDatasetsDrawerStore.getState().setOpen(true);

    dispatchKeydown(document.body, { key: "Escape" });
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(useDatasetsDrawerStore.getState().open).toBe(true);

    useDatasetsDrawerStore.getState().setOpen(false);
    dispatchSpy.mockRestore();
  });

  it("on a phone with nothing to clear, lowers the sheet and keeps its tabs; a selection is cleared first", () => {
    const dispatchSpy = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    render(<KeyboardAdapterHarness />);
    usePhoneSheetStore.setState({ mounted: true, shown: true, tabs: ["datasets", "physics"], active: "physics" });

    // A selection is the first step back: the sheet stays.
    useSelectionStore.getState().applyNodes(new Set(["n1"]));
    dispatchKeydown(document.body, { key: "Escape" });
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(usePhoneSheetStore.getState().shown).toBe(true);

    // Nothing selected: Escape lowers the sheet, and its tabs stay.
    useSelectionStore.getState().clear("all");
    dispatchKeydown(document.body, { key: "Escape" });
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(usePhoneSheetStore.getState()).toMatchObject({ shown: false, tabs: ["datasets", "physics"], active: "physics" });

    // Lowered, the next Escape is the Scene's again.
    dispatchKeydown(document.body, { key: "Escape" });
    expect(dispatchSpy).toHaveBeenCalledTimes(2);

    usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
    dispatchSpy.mockRestore();
  });

  // An AlertDialog's role is `alertdialog` (#196, deleting one of Your mappings over the Scene):
  // the Scene took its Escape first and cleared the selection, and Radix, finding the key already
  // claimed, left the dialog open.
  it("leaves Escape to an alert dialog, which is a modal dialog too", () => {
    const dispatchSpy = vi.spyOn(useInteractionHubStore.getState(), "dispatch");
    render(<KeyboardAdapterHarness />);

    const confirm = document.createElement("div");
    confirm.setAttribute("role", "alertdialog");
    confirm.setAttribute("data-state", "open");
    const keep = document.createElement("button");
    confirm.appendChild(keep);
    document.body.appendChild(confirm);

    const inside = dispatchKeydown(keep, { key: "Escape" });
    expect(inside.defaultPrevented).toBe(false);
    // Open, it is modal: a key that reached the document from behind it is not the Scene's either.
    dispatchKeydown(document.body, { key: "Escape" });
    expect(dispatchSpy).not.toHaveBeenCalled();

    document.body.removeChild(confirm);
    dispatchKeydown(document.body, { key: "Escape" });
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    dispatchSpy.mockRestore();
  });
});

/** The `#59` rows: F/E/H/[/]/0/Home/T route through the engine-intent (document,
 * capture) listener; `?` is a dom-action (window, bubble), like Cmd+K. */
const NEW_ENGINE_INTENT_CASES: Array<{
  key: string;
  init?: KeyboardEventInit;
  assertFired: () => void;
}> = [
  {
    key: "e",
    assertFired: () => expect(expandNodesBatched).toHaveBeenCalledTimes(1),
  },
  {
    key: "h",
    assertFired: () => expect(hideSelectedNodes).toHaveBeenCalledTimes(1),
  },
  {
    key: "[",
    assertFired: () =>
      expect(goToAdjacentBlock).toHaveBeenCalledWith("previous"),
  },
  {
    key: "]",
    assertFired: () => expect(goToAdjacentBlock).toHaveBeenCalledWith("next"),
  },
  {
    key: "t",
    assertFired: () => expect(togglePathLabels).toHaveBeenCalledTimes(1),
  },
  {
    key: "g",
    assertFired: () => expect(toggleGrouping).toHaveBeenCalledTimes(1),
  },
  {
    key: "c",
    assertFired: () => expect(collapseAll).toHaveBeenCalledTimes(1),
  },
  {
    key: "x",
    assertFired: () => expect(expandOneLayer).toHaveBeenCalledTimes(1),
  },
  {
    key: "f",
    assertFired: () => expect(frameSelectionOrFitAll).toHaveBeenCalledTimes(1),
  },
  { key: "0", assertFired: () => expect(fitAllNow).toHaveBeenCalledTimes(1) },
  {
    key: "Home",
    assertFired: () => expect(fitAllNow).toHaveBeenCalledTimes(1),
  },
  {
    key: "z",
    init: { metaKey: true },
    assertFired: () => expect(undo).toHaveBeenCalledTimes(1),
  },
  {
    key: "z",
    init: { metaKey: true, shiftKey: true },
    assertFired: () => expect(redo).toHaveBeenCalledTimes(1),
  },
];

describe("new scene shortcut rows (#59)", () => {
  afterEach(() => {
    cleanup();
    useCheatsheetStore.setState({ isOpen: false });
    vi.mocked(expandNodesBatched).mockClear();
    vi.mocked(hideSelectedNodes).mockClear();
    vi.mocked(goToAdjacentBlock).mockClear();
    vi.mocked(togglePathLabels).mockClear();
    vi.mocked(toggleGrouping).mockClear();
    vi.mocked(collapseAll).mockClear();
    vi.mocked(expandOneLayer).mockClear();
    vi.mocked(frameSelectionOrFitAll).mockClear();
    vi.mocked(fitAllNow).mockClear();
    vi.mocked(undo).mockClear();
    vi.mocked(redo).mockClear();
  });

  it.each(NEW_ENGINE_INTENT_CASES)(
    "'$key' dispatches its command through the engine-intent listener",
    ({ key, init, assertFired }) => {
      render(<KeyboardAdapterHarness />);
      dispatchKeydown(document, { key, ...init });
      assertFired();
    },
  );

  it("C and X are the Scene's Collapse and Expand, named in the cheatsheet's table with no other row on them", () => {
    const rows = SCENE_SHORTCUTS.filter((row) => row.id === "collapse-groups" || row.id === "expand-groups");
    expect(rows.map((row) => [row.keys, row.group])).toEqual([
      ["C", "View"],
      ["X", "View"],
    ]);
    const keys = SCENE_SHORTCUTS.map((row) => row.keys.toLowerCase());
    expect(keys.filter((k) => k === "c")).toHaveLength(1);
    expect(keys.filter((k) => k === "x")).toHaveLength(1);
  });

  it("C and X leave typing, a modifier chord and a modal dialog alone", () => {
    render(<KeyboardAdapterHarness />);
    const input = document.createElement("input");
    document.body.appendChild(input);
    for (const key of ["c", "x"]) {
      dispatchKeydown(input, { key });
      dispatchKeydown(document, { key, metaKey: true });
      dispatchKeydown(document, { key, ctrlKey: true });
      dispatchKeydown(document, { key, shiftKey: true });
    }
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-state", "open");
    document.body.appendChild(dialog);
    dispatchKeydown(document, { key: "c" });
    dispatchKeydown(document, { key: "x" });
    expect(collapseAll).not.toHaveBeenCalled();
    expect(expandOneLayer).not.toHaveBeenCalled();
    document.body.removeChild(input);
    document.body.removeChild(dialog);
  });

  it("'?' toggles the cheatsheet through the dom-action listener", () => {
    render(<CommandPaletteShortcutHarness />);
    expect(useCheatsheetStore.getState().isOpen).toBe(false);

    dispatchKeydown(window, { key: "?" });
    expect(useCheatsheetStore.getState().isOpen).toBe(true);

    dispatchKeydown(window, { key: "?" });
    expect(useCheatsheetStore.getState().isOpen).toBe(false);
  });

  // Fix round 1, M4: `?` deliberately skips the blanket modal-dialog guard so
  // it can close ITS OWN dialog on a second press, but that must not also let
  // it stack on top of some unrelated already-open dialog (e.g. ShareDialog).
  it("'?' does not open the cheatsheet while an unrelated dialog is already open", () => {
    const otherDialog = document.createElement("div");
    otherDialog.setAttribute("role", "dialog");
    otherDialog.setAttribute("data-state", "open");
    document.body.appendChild(otherDialog);

    render(<CommandPaletteShortcutHarness />);
    dispatchKeydown(window, { key: "?" });

    expect(useCheatsheetStore.getState().isOpen).toBe(false);

    document.body.removeChild(otherDialog);
  });

  it("'?' can still close itself even while its own dialog is (still) open", () => {
    useCheatsheetStore.setState({ isOpen: true });
    const ownDialog = document.createElement("div");
    ownDialog.setAttribute("role", "dialog");
    ownDialog.setAttribute("data-state", "open");
    document.body.appendChild(ownDialog);

    render(<CommandPaletteShortcutHarness />);
    dispatchKeydown(window, { key: "?" });

    expect(useCheatsheetStore.getState().isOpen).toBe(false);

    document.body.removeChild(ownDialog);
  });

  it("forwards the current selection to the hide-selected command", () => {
    render(<KeyboardAdapterHarness />);
    dispatchKeydown(document, { key: "h" });

    expect(hideSelectedNodes).toHaveBeenCalledTimes(1);
    const [ids] = vi.mocked(hideSelectedNodes).mock.calls[0]!;
    expect(ids).toBeInstanceOf(Set);
  });

  // #202: the Datasets drawer, its pane and the Blueprint's dock are non-modal dialogs over the
  // Scene. A key pressed in one belongs to its controls: a select's type-ahead, a table's Home.
  it("leaves every single key pressed inside a non-modal dialog to it, but the chords", () => {
    render(<BothHarness />);
    const pane = document.createElement("section");
    pane.setAttribute("role", "dialog");
    pane.setAttribute("aria-modal", "false");
    const table = document.createElement("div");
    table.tabIndex = 0;
    pane.appendChild(table);
    document.body.appendChild(pane);

    for (const { key, init } of NEW_ENGINE_INTENT_CASES.filter((entry) => !entry.init)) {
      dispatchKeydown(table, { key, ...init });
    }
    dispatchKeydown(table, { key: "?" });

    expect(expandNodesBatched).not.toHaveBeenCalled();
    expect(hideSelectedNodes).not.toHaveBeenCalled();
    expect(goToAdjacentBlock).not.toHaveBeenCalled();
    expect(togglePathLabels).not.toHaveBeenCalled();
    expect(toggleGrouping).not.toHaveBeenCalled();
    expect(frameSelectionOrFitAll).not.toHaveBeenCalled();
    expect(fitAllNow).not.toHaveBeenCalled();
    expect(useCheatsheetStore.getState().isOpen).toBe(false);
    // Undo is a chord, not a key a control in the pane takes: it still reaches the Scene.
    dispatchKeydown(table, { key: "z", metaKey: true });
    expect(undo).toHaveBeenCalledTimes(1);

    document.body.removeChild(pane);
  });

  it("leaves a letter typed on a select to the select, whose letters pick an option", () => {
    render(<KeyboardAdapterHarness />);
    const select = document.createElement("select");
    document.body.appendChild(select);
    dispatchKeydown(select, { key: "h" });
    dispatchKeydown(select, { key: "0" });
    expect(hideSelectedNodes).not.toHaveBeenCalled();
    expect(fitAllNow).not.toHaveBeenCalled();
    document.body.removeChild(select);
  });

  it("'?' still closes the cheatsheet from inside its own dialog", () => {
    useCheatsheetStore.setState({ isOpen: true });
    const ownDialog = document.createElement("div");
    ownDialog.setAttribute("role", "dialog");
    ownDialog.setAttribute("data-state", "open");
    const button = document.createElement("button");
    ownDialog.appendChild(button);
    document.body.appendChild(ownDialog);

    render(<CommandPaletteShortcutHarness />);
    dispatchKeydown(button, { key: "?" });
    expect(useCheatsheetStore.getState().isOpen).toBe(false);

    document.body.removeChild(ownDialog);
  });

  it("ignores every new row's keystroke while typing in an input", () => {
    render(<BothHarness />);
    const input = document.createElement("input");
    document.body.appendChild(input);

    for (const { key, init } of NEW_ENGINE_INTENT_CASES) {
      dispatchKeydown(input, { key, ...init });
    }
    dispatchKeydown(input, { key: "?" });

    expect(expandNodesBatched).not.toHaveBeenCalled();
    expect(hideSelectedNodes).not.toHaveBeenCalled();
    expect(goToAdjacentBlock).not.toHaveBeenCalled();
    expect(togglePathLabels).not.toHaveBeenCalled();
    expect(toggleGrouping).not.toHaveBeenCalled();
    expect(frameSelectionOrFitAll).not.toHaveBeenCalled();
    expect(fitAllNow).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();
    expect(useCheatsheetStore.getState().isOpen).toBe(false);

    document.body.removeChild(input);
  });

  it("yields every new engine-intent row while a modal dialog is open, so a keystroke never leaks to the canvas underneath it", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-state", "open");
    document.body.appendChild(dialog);

    render(<KeyboardAdapterHarness />);
    for (const { key, init } of NEW_ENGINE_INTENT_CASES) {
      dispatchKeydown(document, { key, ...init });
    }

    expect(expandNodesBatched).not.toHaveBeenCalled();
    expect(hideSelectedNodes).not.toHaveBeenCalled();
    expect(goToAdjacentBlock).not.toHaveBeenCalled();
    expect(togglePathLabels).not.toHaveBeenCalled();
    expect(toggleGrouping).not.toHaveBeenCalled();
    expect(frameSelectionOrFitAll).not.toHaveBeenCalled();
    expect(fitAllNow).not.toHaveBeenCalled();
    expect(undo).not.toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();

    document.body.removeChild(dialog);
  });

  it("every SCENE_SHORTCUTS row is filed under a cheatsheet group", () => {
    for (const shortcut of SCENE_SHORTCUTS) {
      expect(shortcut.group).toBeTruthy();
    }
  });
});

describe("undo / redo shortcuts (#74)", () => {
  afterEach(() => {
    cleanup();
    vi.mocked(undo).mockClear();
    vi.mocked(redo).mockClear();
  });

  it("Cmd+Z undoes (no Shift)", () => {
    render(<KeyboardAdapterHarness />);
    dispatchKeydown(document, { key: "z", metaKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
    expect(redo).not.toHaveBeenCalled();
  });

  it("Ctrl+Z also undoes (cross-platform)", () => {
    render(<KeyboardAdapterHarness />);
    dispatchKeydown(document, { key: "z", ctrlKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("Shift+Cmd+Z redoes, not undoes", () => {
    render(<KeyboardAdapterHarness />);
    dispatchKeydown(document, { key: "z", metaKey: true, shiftKey: true });
    expect(redo).toHaveBeenCalledTimes(1);
    expect(undo).not.toHaveBeenCalled();
  });

  it("Ctrl+Shift+Z also redoes", () => {
    render(<KeyboardAdapterHarness />);
    dispatchKeydown(document, { key: "z", ctrlKey: true, shiftKey: true });
    expect(redo).toHaveBeenCalledTimes(1);
  });

  it("neither fires with both Cmd and Ctrl held", () => {
    render(<KeyboardAdapterHarness />);
    dispatchKeydown(document, { key: "z", metaKey: true, ctrlKey: true });
    expect(undo).not.toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();
  });

  it("neither fires with Alt also held", () => {
    render(<KeyboardAdapterHarness />);
    dispatchKeydown(document, { key: "z", metaKey: true, altKey: true });
    expect(undo).not.toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();
  });

  it("bare 'z' with no modifier does nothing", () => {
    render(<KeyboardAdapterHarness />);
    dispatchKeydown(document, { key: "z" });
    expect(undo).not.toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();
  });

  it("both rows are grouped under Queries in the cheatsheet", () => {
    const undoRow = SCENE_SHORTCUTS.find((s) => s.id === "undo-query-change");
    const redoRow = SCENE_SHORTCUTS.find((s) => s.id === "redo-query-change");
    expect(undoRow?.group).toBe("Queries");
    expect(redoRow?.group).toBe("Queries");
  });
});

describe("the Blueprint key (#159)", () => {
  beforeEach(() => {
    useLensStore.setState({ open: false, focus: null, pins: {} });
  });
  afterEach(cleanup);

  it("B shows and hides the Blueprint", () => {
    render(<BothHarness />);
    dispatchKeydown(document, { key: "b" });
    expect(useLensStore.getState().open).toBe(true);
    dispatchKeydown(document, { key: "B", shiftKey: false });
    expect(useLensStore.getState().open).toBe(false);
  });

  it("is listed under View as 'Show or hide the Blueprint'", () => {
    expect(
      SCENE_SHORTCUTS.find((row) => row.id === "toggle-blueprint"),
    ).toMatchObject({
      label: "Show or hide the Blueprint",
      keys: "B",
      group: "View",
    });
  });

  it("leaves the graph's own keys working while the Blueprint is over it: H, E, T, G, F and 0 still act", () => {
    useLensStore.setState({ open: true });
    render(<BothHarness />);
    for (const key of ["h", "e", "t", "g", "f", "0"])
      dispatchKeydown(document, { key });

    expect(hideSelectedNodes).toHaveBeenCalledTimes(1);
    expect(expandNodesBatched).toHaveBeenCalledTimes(1);

    expect(togglePathLabels).toHaveBeenCalledTimes(1);
    expect(toggleGrouping).toHaveBeenCalledTimes(1);
    expect(frameSelectionOrFitAll).toHaveBeenCalledTimes(1);
    expect(fitAllNow).toHaveBeenCalledTimes(1);
    // The Blueprint stays up the whole time.
    expect(useLensStore.getState().open).toBe(true);

    for (const mock of [
      hideSelectedNodes,
      expandNodesBatched,
      togglePathLabels,
      toggleGrouping,
      frameSelectionOrFitAll,
      fitAllNow,
    ]) {
      vi.mocked(mock).mockClear();
    }
  });

  it("leaves B alone while typing, with a modifier, or behind a modal dialog", () => {
    render(<BothHarness />);
    const input = document.createElement("input");
    document.body.appendChild(input);
    dispatchKeydown(input, { key: "b" });
    dispatchKeydown(document, { key: "b", metaKey: true });
    dispatchKeydown(document, { key: "b", shiftKey: true });

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-state", "open");
    document.body.appendChild(dialog);
    dispatchKeydown(document, { key: "b" });

    expect(useLensStore.getState().open).toBe(false);
    document.body.removeChild(input);
    document.body.removeChild(dialog);
  });
});

/** A stand-in for the real scene canvas element `EventHandlers` marks with `data-scene-canvas="true"` and focuses on pointer-down. */
const mountFocusedSceneCanvas = (): HTMLElement => {
  const el = document.createElement("div");
  el.tabIndex = 0;
  el.dataset.sceneCanvas = "true";
  document.body.appendChild(el);
  el.focus();
  return el;
};

describe("arrow-key walk (#69, the directed walk of ticket 152)", () => {
  // K1 fix round 2: the "exactly one selected" gate now reads
  // `getActiveSelectedIds`, so a selected id must be a real, active node in
  // the graph store to count — a bare `selectNode` call is no longer enough.
  beforeEach(() => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("n1", {
      id: "n1",
      label: "n1",
      type: "Node",
      active: true,
    });
    brain.mutate.addNode("n2", {
      id: "n2",
      label: "n2",
      type: "Node",
      active: true,
    });
    useGraphStore.setState({ brain });
  });

  afterEach(() => {
    cleanup();
    useSelectionStore.getState().clear();
    useNamedQueryStore.getState().clear();
    vi.mocked(walkSelectionInDirection).mockClear();
  });

  // The directed walk (ticket semantra/obsidian-demo/152): Up steps, Left and Right pick, Down turns.
  it.each([
    ["ArrowUp", "walk-step"],
    ["ArrowLeft", "walk-choose"],
    ["ArrowRight", "walk-choose"],
    ["ArrowDown", "walk-turn"],
  ])(
    "'%s' runs the walk's %s row when the scene canvas is focused and exactly one node is selected",
    (key, id) => {
      const canvas = mountFocusedSceneCanvas();
      selectNode("n1", "replace");
      render(<KeyboardAdapterHarness />);

      const event = dispatchKeydown(document, { key });

      expect(walkSelectionInDirection).toHaveBeenCalledTimes(1);
      expect(walkSelectionInDirection).toHaveBeenCalledWith(key);
      expect(event.defaultPrevented).toBe(true);
      expect(SCENE_SHORTCUTS.filter((row) => row.matches(event)).map((row) => row.id)).toEqual([id]);
      document.body.removeChild(canvas);
    },
  );

  it.each(["ArrowUp", "ArrowLeft", "ArrowRight", "ArrowDown"])(
    "Shift+'%s' runs the collecting twin, from the node picked last",
    (key) => {
      const canvas = mountFocusedSceneCanvas();
      selectNode(["n1", "n2"], "replace");
      render(<KeyboardAdapterHarness />);

      dispatchKeydown(document, { key, shiftKey: true });

      expect(walkSelectionInDirection).toHaveBeenCalledTimes(1);
      expect(walkSelectionInDirection).toHaveBeenCalledWith(key, { extend: true });
      document.body.removeChild(canvas);
    },
  );

  it("does not fire inside a docked Panel", () => {
    selectNode("n1", "replace");
    const panel = document.createElement("div");
    panel.setAttribute("data-semantra-panel", "");
    const button = document.createElement("button");
    panel.appendChild(button);
    document.body.appendChild(panel);
    button.focus();
    render(<KeyboardAdapterHarness />);

    dispatchKeydown(button, { key: "ArrowUp" });

    expect(walkSelectionInDirection).not.toHaveBeenCalled();
    document.body.removeChild(panel);
  });

  it("does not fire when nothing is selected", () => {
    const canvas = mountFocusedSceneCanvas();
    render(<KeyboardAdapterHarness />);

    dispatchKeydown(document, { key: "ArrowUp" });

    expect(walkSelectionInDirection).not.toHaveBeenCalled();
    document.body.removeChild(canvas);
  });

  it("does not fire when more than one node is selected", () => {
    const canvas = mountFocusedSceneCanvas();
    selectNode(["n1", "n2"], "replace");
    render(<KeyboardAdapterHarness />);

    dispatchKeydown(document, { key: "ArrowUp" });

    expect(walkSelectionInDirection).not.toHaveBeenCalled();
    document.body.removeChild(canvas);
  });

  it("does not fire when the scene canvas is not focused (a single node IS selected)", () => {
    selectNode("n1", "replace");
    render(<KeyboardAdapterHarness />);

    dispatchKeydown(document, { key: "ArrowUp" });

    expect(walkSelectionInDirection).not.toHaveBeenCalled();
  });

  it("does not fire while a modal dialog is open", () => {
    const canvas = mountFocusedSceneCanvas();
    selectNode("n1", "replace");
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("data-state", "open");
    document.body.appendChild(dialog);
    render(<KeyboardAdapterHarness />);

    dispatchKeydown(document, { key: "ArrowUp" });

    expect(walkSelectionInDirection).not.toHaveBeenCalled();
    document.body.removeChild(dialog);
    document.body.removeChild(canvas);
  });

  it("does not fire while typing in an input", () => {
    const canvas = mountFocusedSceneCanvas();
    selectNode("n1", "replace");
    const input = document.createElement("input");
    document.body.appendChild(input);
    render(<KeyboardAdapterHarness />);

    dispatchKeydown(input, { key: "ArrowUp" });

    expect(walkSelectionInDirection).not.toHaveBeenCalled();
    document.body.removeChild(input);
    document.body.removeChild(canvas);
  });

  it("names the walk's keys in the cheatsheet, under 'Select and explore'", () => {
    const rows = SCENE_SHORTCUTS.filter((s) => s.id.startsWith("walk-"));
    expect(rows.map((row) => [row.keys, row.group])).toEqual([
      ["↑", "Select and explore"],
      ["← / →", "Select and explore"],
      ["↓", "Select and explore"],
      ["Shift+↑", "Select and explore"],
      ["+ / -", "Select and explore"],
      ["V", "Select and explore"],
    ]);
  });

  // Ticket semantra/obsidian-demo/153: plus and minus change how far ahead the walk shows, V hides
  // or fades the rest, only while a walk stands.
  describe("the walk's reach and hide keys (153)", () => {
    const standingWalk = () =>
      useDirectedWalkStore.setState({
        walk: {
          anchor: "n1",
          heading: "forward",
          choices: { ids: [], edgeKeys: [], pick: -1 },
          trail: { nodeIds: ["n1"], edgeKeys: [] },
          depth: 1,
          hideRest: false,
        },
      });

    afterEach(() => {
      useDirectedWalkStore.setState({ walk: null });
      vi.mocked(changeWalkDepth).mockClear();
      vi.mocked(toggleWalkHideRest).mockClear();
    });

    it.each([
      [{ key: "+", shiftKey: true }, 1],
      [{ key: "=" }, 1],
      [{ key: "-" }, -1],
      [{ key: "_", shiftKey: true }, -1],
    ])("%o changes the reach by %i while a walk stands", (init, step) => {
      const canvas = mountFocusedSceneCanvas();
      selectNode("n1", "replace");
      standingWalk();
      render(<KeyboardAdapterHarness />);

      const event = dispatchKeydown(document, init);

      expect(changeWalkDepth).toHaveBeenCalledWith(step);
      expect(event.defaultPrevented).toBe(true);
      expect(SCENE_SHORTCUTS.filter((row) => row.matches(event)).map((row) => row.id)).toEqual(["walk-reach"]);
      document.body.removeChild(canvas);
    });

    it("V toggles the hide, and H still hides the selected nodes, not the walk's links", () => {
      const canvas = mountFocusedSceneCanvas();
      selectNode("n1", "replace");
      standingWalk();
      render(<KeyboardAdapterHarness />);

      dispatchKeydown(document, { key: "v" });
      expect(toggleWalkHideRest).toHaveBeenCalledTimes(1);
      const h = dispatchKeydown(document, { key: "h" });
      expect(SCENE_SHORTCUTS.filter((row) => row.matches(h)).map((row) => row.id)).toEqual(["hide-selected"]);
      expect(toggleWalkHideRest).toHaveBeenCalledTimes(1);
      vi.mocked(hideSelectedNodes).mockClear();
      document.body.removeChild(canvas);
    });

    it("does nothing with no walk, with the canvas not focused, or inside a field", () => {
      selectNode("n1", "replace");
      render(<KeyboardAdapterHarness />);
      const canvas = mountFocusedSceneCanvas();
      dispatchKeydown(document, { key: "=" });
      dispatchKeydown(document, { key: "v" });
      document.body.removeChild(canvas);

      standingWalk();
      dispatchKeydown(document, { key: "=" });
      const input = document.createElement("input");
      document.body.appendChild(input);
      input.focus();
      dispatchKeydown(input, { key: "-" });
      dispatchKeydown(input, { key: "v" });
      input.remove();

      expect(changeWalkDepth).not.toHaveBeenCalled();
      expect(toggleWalkHideRest).not.toHaveBeenCalled();
    });
  });
});

// Ticket 071: Cmd-K and `/` open the command palette as a centred pop-up, wherever the keyboard is
// on the Scene.
describe("the command palette's keys (071)", () => {
  afterEach(() => {
    cleanup();
    useCommandPaletteStore.getState().close();
  });

  it("`/` opens the pop-up through the dom-action listener", () => {
    render(<CommandPaletteShortcutHarness />);
    const event = dispatchKeydown(window, { key: "/" });
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    expect(event.defaultPrevented).toBe(true);
  });

  it("`/` leaves an open pop-up open", () => {
    useCommandPaletteStore.getState().open();
    render(<CommandPaletteShortcutHarness />);
    dispatchKeydown(window, { key: "/" });
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
  });

  it("`/` types in a text field", () => {
    const field = document.createElement("input");
    document.body.appendChild(field);
    render(<CommandPaletteShortcutHarness />);
    dispatchKeydown(field, { key: "/" });
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    field.remove();
  });

  it("`/` opens nothing behind an open dialog of either kind (#196)", () => {
    const confirm = document.createElement("div");
    confirm.setAttribute("role", "alertdialog");
    confirm.setAttribute("data-state", "open");
    document.body.appendChild(confirm);
    render(<CommandPaletteShortcutHarness />);
    dispatchKeydown(window, { key: "/" });
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
    confirm.remove();
  });

  it("`/` with Cmd or Ctrl held is not the palette's", () => {
    render(<CommandPaletteShortcutHarness />);
    dispatchKeydown(window, { key: "/", metaKey: true });
    dispatchKeydown(window, { key: "/", ctrlKey: true });
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  it("Cmd-K opens the pop-up and a second Cmd-K closes it", () => {
    render(<CommandPaletteShortcutHarness />);
    dispatchKeydown(window, { key: "k", metaKey: true });
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    dispatchKeydown(window, { key: "k", metaKey: true });
    expect(useCommandPaletteStore.getState().isOpen).toBe(false);
  });

  // Fix round 1: Cmd-K is global. It reaches the Scene from a Panel's text input, and it never stacks
  // the pop-up over another modal (Share, the cheatsheet, an AlertDialog).
  it("Cmd-K in a Panel's focused text input opens the pop-up", () => {
    const panel = document.createElement("section");
    panel.setAttribute("data-semantra-panel", "scene-queries");
    const filter = document.createElement("input");
    panel.appendChild(filter);
    document.body.appendChild(panel);
    filter.focus();
    render(<CommandPaletteShortcutHarness />);
    const event = dispatchKeydown(filter, { key: "k", metaKey: true });
    expect(useCommandPaletteStore.getState().isOpen).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    panel.remove();
  });

  it("Cmd-K opens nothing over another modal dialog of either kind", () => {
    render(<CommandPaletteShortcutHarness />);
    for (const role of ["dialog", "alertdialog"]) {
      const other = document.createElement("div");
      other.setAttribute("role", role);
      other.setAttribute("data-state", "open");
      document.body.appendChild(other);
      dispatchKeydown(window, { key: "k", metaKey: true });
      expect(useCommandPaletteStore.getState().isOpen).toBe(false);
      other.remove();
    }
  });

  it("lists `/` in the cheatsheet beside Cmd-K", () => {
    const row = SCENE_SHORTCUTS.find((shortcut) => shortcut.id === "open-command-palette");
    expect(row).toMatchObject({ keys: "/", scope: "dom-action", group: "Queries" });
  });
});
