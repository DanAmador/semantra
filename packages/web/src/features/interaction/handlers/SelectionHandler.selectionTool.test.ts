import { describe, expect, it, vi, beforeEach } from "vitest";

import { SelectionHandler } from "./SelectionHandler";

import { SelectionClearHandler } from "@/features/interaction/handlers/SelectionClearHandler";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { clearSelection, selectNode } from "@/features/interaction/state/selectionActions";
import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";

const { namedQueryStoreState, SELECTION_SINGLETON_ID } = vi.hoisted(() => ({
  namedQueryStoreState: {
    queries: [] as Array<{
      id: string;
      active?: boolean;
      producer: { kind: string; source: { kind: string; ids: string[] } };
    }>,
    upsert: vi.fn(),
    setActiveQuery: vi.fn(),
    subscribe: vi.fn(() => () => {}),
  },
  SELECTION_SINGLETON_ID: "selection:current",
}));

vi.mock("@/features/interaction/state/selectionLayerCommands", () => ({
  SELECTION_SINGLETON_ID,
  ensureSelectionSingleton: () => SELECTION_SINGLETON_ID,
}));

vi.mock("@/entities/query/store/namedQueryStore", () => ({
  useNamedQueryStore: {
    getState: () => namedQueryStoreState,
    subscribe: namedQueryStoreState.subscribe,
  },
}));

/** Builds a handler wired to the real selection actions/store (not fakes), so
 * `getSelectedNodeIds()` reflects toggle mutations the same way production does. */
const makeHandler = () =>
  new SelectionHandler(
    () => true,
    () => ({ selectNode, selectEdge: vi.fn() })
  );

const baseIntent = (overrides: {
  id: string;
  modifiers?: Partial<{ shift: boolean; ctrl: boolean; alt: boolean; meta: boolean }>;
  mode?: "add" | "remove" | "replace";
}) => ({
  type: "selectEnd" as const,
  target: { type: "node" as const, id: overrides.id },
  wasDrag: false,
  pointer: { id: 1, source: "touch" as const },
  timestamp: Date.now(),
  modifiers: {
    shift: false,
    ctrl: false,
    alt: false,
    meta: false,
    ...overrides.modifiers,
  },
  ...(overrides.mode !== undefined ? { mode: overrides.mode } : {}),
});

describe("SelectionHandler + selection tool (M-R4 toggle matrix)", () => {
  beforeEach(() => {
    namedQueryStoreState.queries = [];
    namedQueryStoreState.upsert.mockReset();
    clearSelection("all");
    useSelectionToolStore.getState().exitTool();
  });

  it("tool off (default): plain tap replaces, byte-identical to today", () => {
    selectNode("n1", "replace");
    const handler = makeHandler();

    handler.handle(baseIntent({ id: "n2" }));

    expect(Array.from(getSelectedNodeIds())).toEqual(["n2"]);
  });

  it("tool on, no modifiers: tap adds an absent node", () => {
    useSelectionToolStore.getState().setTool("select");
    const handler = makeHandler();

    handler.handle(baseIntent({ id: "n1" }));

    expect(getSelectedNodeIds().has("n1")).toBe(true);
  });

  it("tool on, no modifiers: second tap on the same node removes it (true toggle)", () => {
    useSelectionToolStore.getState().setTool("select");
    const handler = makeHandler();

    handler.handle(baseIntent({ id: "n1" })); // add
    expect(getSelectedNodeIds().has("n1")).toBe(true);

    handler.handle(baseIntent({ id: "n1" })); // remove
    expect(getSelectedNodeIds().has("n1")).toBe(false);
  });

  it("tool on, existing multi-selection: tap on a present node removes only that node", () => {
    useSelectionToolStore.getState().setTool("select");
    selectNode("n1", "replace");
    selectNode("n2", "add");
    const handler = makeHandler();

    handler.handle(baseIntent({ id: "n1" }));

    expect(Array.from(getSelectedNodeIds()).sort()).toEqual(["n2"]);
  });

  it("a Shift-tap toggles like the armed tool: it takes back a node already selected", () => {
    useSelectionToolStore.getState().setTool("select");
    selectNode("n1", "replace");
    selectNode("n2", "add");
    const handler = makeHandler();

    handler.handle(baseIntent({ id: "n1", modifiers: { shift: true } }));
    expect(Array.from(getSelectedNodeIds())).toEqual(["n2"]);

    handler.handle(baseIntent({ id: "n1", modifiers: { shift: true } }));
    expect(Array.from(getSelectedNodeIds()).sort()).toEqual(["n1", "n2"]);
  });

  it("tool off: Shift, Ctrl or Meta-click adds a node, and takes it back on a second click", () => {
    selectNode("n1", "replace");
    const handler = makeHandler();

    for (const modifiers of [{ shift: true }, { ctrl: true }, { meta: true }]) {
      handler.handle(baseIntent({ id: "n2", modifiers }));
      expect(Array.from(getSelectedNodeIds()).sort()).toEqual(["n1", "n2"]);
      handler.handle(baseIntent({ id: "n2", modifiers }));
      expect(Array.from(getSelectedNodeIds())).toEqual(["n1"]);
    }
  });

  it("tool on, explicit intent.mode still wins over toggle resolution", () => {
    useSelectionToolStore.getState().setTool("select");
    selectNode("n1", "replace");
    const handler = makeHandler();

    handler.handle(baseIntent({ id: "n1", mode: "replace" }));

    // explicit "replace" mode, not the toggle-derived "remove"
    expect(Array.from(getSelectedNodeIds())).toEqual(["n1"]);
  });

  it("Escape/clear exits the selection tool", () => {
    useSelectionToolStore.getState().setTool("select");
    const clearHandler = new SelectionClearHandler(() => ({
      clearSelection: (target = "all") => clearSelection(target),
      clearHovered: vi.fn(),
    }));

    clearHandler.handle({
      type: "clear",
      target: { type: "canvas", id: null },
      source: "keyboard",
    } as never);

    expect(useSelectionToolStore.getState().tool).toBe("none");
  });

  it("after clear exits the tool, a subsequent plain tap falls back to replace (tool-off default)", () => {
    useSelectionToolStore.getState().setTool("select");
    selectNode("n1", "replace");
    const clearHandler = new SelectionClearHandler(() => ({
      clearSelection: (target = "all") => clearSelection(target),
      clearHovered: vi.fn(),
    }));
    clearHandler.handle({
      type: "clear",
      target: { type: "canvas", id: null },
      source: "keyboard",
    } as never);

    selectNode("n2", "replace");
    const handler = makeHandler();
    handler.handle(baseIntent({ id: "n3" }));

    expect(Array.from(getSelectedNodeIds())).toEqual(["n3"]);
  });
});
