import { createElement , act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SelectionHandler } from "./SelectionHandler";

import { SelectionClearHandler } from "@/features/interaction/handlers/SelectionClearHandler";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import {
  clearSelection,
  selectNode,
} from "@/features/interaction/state/selectionActions";
import { Viewport } from "@/features/scene/canvas/Viewport";

const { namedQueryStoreState, KeyboardEventStub, MouseEventStub, SELECTION_SINGLETON_ID } = vi.hoisted(() => {
  class HoistedKeyboardEventStub {}
  class HoistedMouseEventStub {}

  return {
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
    KeyboardEventStub: HoistedKeyboardEventStub,
    MouseEventStub: HoistedMouseEventStub,
    SELECTION_SINGLETON_ID: "system:selection-active",
  };
});

let latestCanvasProps: Record<string, unknown> | null = null;

vi.mock("@react-three/fiber", () => ({
  Canvas: (props: Record<string, unknown>) => {
    latestCanvasProps = props;
    return createElement("div", { "data-testid": "mock-canvas" }, props.children as React.ReactNode);
  },
}));

// The empty-canvas test renders the real <Viewport>, which short-circuits to a
// no-op without WebGL; keep WebGL checks happy.
vi.mock("@/features/scene/canvas/webglSupport", () => ({
  detectWebGL2: () => true,
  __resetWebGL2DetectionCache: () => {},
}));

vi.mock("@/features/interaction/ui/CanvasContextMenu/CanvasContextMenu", () => ({
  CanvasContextMenu: () => null,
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

describe("SelectionHandler plain-click semantics", () => {
  beforeEach(() => {
    if (!("KeyboardEvent" in globalThis)) {
      Object.assign(globalThis, { KeyboardEvent: KeyboardEventStub });
    }
    if (!("MouseEvent" in globalThis)) {
      Object.assign(globalThis, { MouseEvent: MouseEventStub });
    }
    latestCanvasProps = null;
    namedQueryStoreState.queries = [];
    namedQueryStoreState.upsert.mockReset();
    clearSelection("all");
    useInteractionHubStore.getState().registry.clear();
  });

  it("plain click defaults to replace and collapses a multi-selection", () => {
    const selectedNodeIds = new Set(["n1", "n2"]);
    const mockSelectNode = vi.fn((id: string, mode: "add" | "remove" | "replace") => {
      if (mode === "replace") {
        selectedNodeIds.clear();
        selectedNodeIds.add(id);
        return;
      }
      if (mode === "remove") {
        selectedNodeIds.delete(id);
        return;
      }
      selectedNodeIds.add(id);
    });

    const handler = new SelectionHandler(
      () => true,
      () => ({
        selectNode: mockSelectNode,
        selectEdge: vi.fn(),
      }),
    );

    const handled = handler.handle({
      type: "selectEnd",
      target: { type: "node", id: "n2" },
      wasDrag: false,
      pointer: { id: 1, source: "mouse" },
      timestamp: Date.now(),
      modifiers: { shift: false, ctrl: false, alt: false, meta: false },
    });

    expect(handled).toBe(true);
    expect(mockSelectNode).toHaveBeenCalledWith("n2", "replace");
    expect(Array.from(selectedNodeIds)).toEqual(["n2"]);
  });

  it("modifier click keeps additive selection reachable", () => {
    const mockSelectNode = vi.fn();
    const handler = new SelectionHandler(
      () => true,
      () => ({
        selectNode: mockSelectNode,
        selectEdge: vi.fn(),
      }),
    );

    handler.handle({
      type: "selectEnd",
      target: { type: "node", id: "n2" },
      wasDrag: false,
      pointer: { id: 1, source: "mouse" },
      timestamp: Date.now(),
      modifiers: { shift: true, ctrl: false, alt: false, meta: false },
    });

    expect(mockSelectNode).toHaveBeenCalledWith("n2", "add");
  });

  it("clear dispatch clears selection", () => {
    selectNode("n1", "replace");
    useInteractionHubStore.getState().registerHandler(
      "selectionClear",
      new SelectionClearHandler(() => ({
        clearSelection: (target = "all") => clearSelection(target),
        clearHovered: vi.fn(),
      })),
    );

    act(() => {
      useInteractionHubStore.getState().dispatchIntent({
        type: "clear",
        target: { type: "canvas", id: null },
        source: "keyboard",
      });
    });

    expect(getSelectedNodeIds().size).toBe(0);
  });

  it("empty-canvas click dispatch clears selection", () => {
    selectNode("n1", "replace");
    useInteractionHubStore.getState().registerHandler(
      "selectionClear",
      new SelectionClearHandler(() => ({
        clearSelection: (target = "all") => clearSelection(target),
        clearHovered: vi.fn(),
      })),
    );

    renderToStaticMarkup(createElement(Viewport));

    const pointerDown = {
      clientX: 10,
      clientY: 10,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
    };
    const pointerMissed = {
      button: 0,
      clientX: 10,
      clientY: 10,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
    };

    (latestCanvasProps?.onPointerDown as ((event: { clientX: number; clientY: number }) => void) | undefined)?.(
      pointerDown,
    );
    (latestCanvasProps?.onPointerMissed as ((event: { button: number; clientX: number; clientY: number }) => void) | undefined)?.(
      pointerMissed,
    );

    expect(getSelectedNodeIds().size).toBe(0);
  });
});
