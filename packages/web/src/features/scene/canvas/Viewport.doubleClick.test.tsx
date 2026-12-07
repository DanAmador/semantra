// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useHoverStore } from "@/entities/brain/store";
import type { AllIntents } from "@/features/interaction/intents";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { getSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { clearSelection, selectNode } from "@/features/interaction/state/selectionActions";
import { Viewport } from "@/features/scene/canvas/Viewport";

let latestCanvasProps: Record<string, unknown> | null = null;

// vi.mock calls are hoisted above these imports by vitest, so Viewport picks up
// the mocked Canvas below regardless of textual order.
vi.mock("@react-three/fiber", () => ({
  Canvas: (props: Record<string, unknown>) => {
    latestCanvasProps = props;
    return createElement("div", { "data-testid": "mock-canvas" }, props.children as React.ReactNode);
  },
}));

vi.mock("@/features/scene/canvas/webglSupport", () => ({
  detectWebGL2: () => true,
  __resetWebGL2DetectionCache: () => {},
}));

vi.mock("@/features/interaction/ui/CanvasContextMenu/CanvasContextMenu", () => ({
  CanvasContextMenu: () => null,
}));

const fireDoubleClick = () => {
  const doubleClickHandler = latestCanvasProps?.onDoubleClick as
    | ((event: { nativeEvent: Record<string, unknown> }) => void)
    | undefined;
  doubleClickHandler?.({
    nativeEvent: {
      clientX: 10,
      clientY: 10,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
    },
  });
};

describe("Viewport double-click", () => {
  beforeEach(() => {
    latestCanvasProps = null;
    useInteractionHubStore.getState().registry.clear();
    useHoverStore.getState().clearHovered();
    clearSelection("all");
  });

  afterEach(() => {
    useInteractionHubStore.getState().registry.clear();
    useHoverStore.getState().clearHovered();
    clearSelection("all");
  });

  it("dispatches a cameraFocus node intent when double-clicking over a hovered node, and never clears", () => {
    const dispatched: AllIntents[] = [];
    useInteractionHubStore.getState().registerHandler("probe", {
      canHandle: () => true,
      handle: (intent) => {
        dispatched.push(intent);
        return false;
      },
    });

    useHoverStore.getState().setHoveredNode("n1", "replace");

    renderToStaticMarkup(createElement(Viewport));
    fireDoubleClick();

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: "cameraFocus",
      mode: "manual",
      target: { type: "node", id: "n1" },
    });
    expect(dispatched.some((intent) => intent.type === "clear")).toBe(false);
  });

  it("dispatches a cameraFocus centroid intent when double-clicking empty canvas", () => {
    const dispatched: AllIntents[] = [];
    useInteractionHubStore.getState().registerHandler("probe", {
      canHandle: () => true,
      handle: (intent) => {
        dispatched.push(intent);
        return false;
      },
    });

    renderToStaticMarkup(createElement(Viewport));
    fireDoubleClick();

    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: "cameraFocus",
      mode: "manual",
      target: { type: "centroid" },
    });
  });

  it("keeps the current selection across a double-click on the selected node", () => {
    selectNode("n1", "replace");

    useHoverStore.getState().setHoveredNode("n1", "replace");

    renderToStaticMarkup(createElement(Viewport));
    fireDoubleClick();

    expect(Array.from(getSelectedNodeIds())).toEqual(["n1"]);
  });
});
