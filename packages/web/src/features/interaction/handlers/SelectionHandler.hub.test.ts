import { beforeEach, describe, expect, it, vi } from "vitest";

import { SelectionHandler } from "./SelectionHandler";

import { useSelectionToolStore } from "@/features/interaction/state/selectionToolStore";

/**
 * A click on a folded Group's hub opens it (ticket semantra/supernodes/046); the node is selected
 * first, as any click does. Shift, Ctrl, ⌘, the armed selection tool and Explore (a long press on a
 * phone, which brings a mode of its own) only select.
 */

const selectNode = vi.fn();
const onPlainNodeClick = vi.fn();
const handler = () =>
  new SelectionHandler(
    () => true,
    () => ({ selectNode, selectEdge: vi.fn() }),
    onPlainNodeClick
  );

const click = (
  modifiers: Partial<{ shift: boolean; ctrl: boolean; alt: boolean; meta: boolean }> = {},
  mode?: "add" | "remove" | "replace",
  timestamp = 0,
  id = "hub"
) =>
  ({
    type: "selectEnd" as const,
    target: { type: "node" as const, id },
    wasDrag: false,
    modifiers: { shift: false, ctrl: false, alt: false, meta: false, ...modifiers },
    ...(mode ? { mode } : {}),
    pointer: { id: 1, source: "mouse" as const },
    source: "pointer" as const,
    timestamp,
  }) as never;

beforeEach(() => {
  selectNode.mockClear();
  onPlainNodeClick.mockClear();
  useSelectionToolStore.getState().setTool("none");
});

describe("SelectionHandler: a plain click on a node", () => {
  it("selects it, then tells the Scene so a hub can open", () => {
    expect(handler().handle(click())).toBe(true);
    expect(selectNode).toHaveBeenCalledWith("hub", "replace");
    expect(onPlainNodeClick).toHaveBeenCalledWith("hub");
    expect(selectNode.mock.invocationCallOrder[0]).toBeLessThan(onPlainNodeClick.mock.invocationCallOrder[0]!);
  });

  it("opens nothing for Shift, Ctrl or ⌘ (they collect), nor Explore's own mode", () => {
    handler().handle(click({ shift: true }));
    handler().handle(click({ ctrl: true }));
    handler().handle(click({ meta: true }));
    handler().handle(click({}, "replace"));
    expect(selectNode).toHaveBeenCalledTimes(4);
    expect(onPlainNodeClick).not.toHaveBeenCalled();
  });

  it("opens nothing while the selection tool is armed, and nothing when the Scene cannot be interacted with", () => {
    useSelectionToolStore.getState().setTool("select");
    handler().handle(click());
    expect(onPlainNodeClick).not.toHaveBeenCalled();
    useSelectionToolStore.getState().setTool("none");
    expect(new SelectionHandler(() => false, () => ({ selectNode, selectEdge: vi.fn() }), onPlainNodeClick).handle(click())).toBe(false);
    expect(onPlainNodeClick).not.toHaveBeenCalled();
  });
});

describe("SelectionHandler: a double click or double tap on a hub", () => {
  it("opens one layer: the second click of the pair, on the same node within the window, opens nothing", () => {
    const one = handler();
    one.handle(click({}, undefined, 1000));
    one.handle(click({}, undefined, 1200));
    expect(selectNode).toHaveBeenCalledTimes(2);
    expect(onPlainNodeClick).toHaveBeenCalledTimes(1);
  });

  it("opens again once the window has passed, and for another node at once", () => {
    const one = handler();
    one.handle(click({}, undefined, 1000));
    one.handle(click({}, undefined, 1600));
    expect(onPlainNodeClick).toHaveBeenCalledTimes(2);
    one.handle(click({}, undefined, 1700, "other"));
    expect(onPlainNodeClick).toHaveBeenCalledTimes(3);
  });
});
