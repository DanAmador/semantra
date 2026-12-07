// @vitest-environment jsdom
import type { IDockviewHeaderActionsProps } from "dockview-react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GroupActions } from "./GroupActions";

afterEach(cleanup);

const props = (close: () => void) =>
  ({
    api: { location: { type: "grid" }, onDidLocationChange: () => ({ dispose() {} }) },
    containerApi: {},
    group: {
      activePanel: { api: { close } },
      api: { onDidActivePanelChange: () => ({ dispose() {} }) },
    },
  }) as unknown as IDockviewHeaderActionsProps;

describe("GroupActions Close Panel", () => {
  it("is a real focusable button that closes the active Panel", () => {
    const close = vi.fn();
    render(<GroupActions {...props(close)} />);
    const button = screen.getByRole("button", { name: "Close Panel" });
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("type")).toBe("button");
    expect(button.tabIndex).toBe(0);
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button); // a native button turns Enter into this click
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("GroupActions Dock", () => {
  it("floats Scene Queries, then docks it on the left, its own side", () => {
    let location = "grid";
    const listeners: Array<() => void> = [];
    const moveTo = vi.fn();
    const group = {
      panels: [{ id: "hierarchy-explorer" }],
      activePanel: undefined,
      api: { onDidActivePanelChange: () => ({ dispose() {} }), moveTo },
    };
    const addFloatingGroup = vi.fn(() => {
      location = "floating";
      listeners.forEach((l) => l());
    });
    render(
      <GroupActions
        {...({
          api: {
            get location() {
              return { type: location };
            },
            onDidLocationChange: (l: () => void) => {
              listeners.push(l);
              return { dispose() {} };
            },
          },
          containerApi: { addFloatingGroup },
          group,
        } as unknown as IDockviewHeaderActionsProps)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Float" }));
    expect(addFloatingGroup).toHaveBeenCalledWith(group);
    fireEvent.click(screen.getByRole("button", { name: "Dock" }));
    expect(moveTo).toHaveBeenCalledWith({ position: "left" });
  });
});

describe("GroupActions buttons", () => {
  it("offers Float, the three moves, Close Panel and Maximise, and no way to open a new window", () => {
    render(<GroupActions {...props(vi.fn())} />);
    const names = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(["Float", "Move left", "Move right", "Move down", "Close Panel", "Maximise"]);
  });
});

describe("GroupActions moves", () => {
  it("moves the group left, right and down from real focusable buttons", () => {
    const moveTo = vi.fn();
    const p = props(vi.fn());
    (p.group as unknown as { api: Record<string, unknown> }).api.moveTo = moveTo;
    render(<GroupActions {...p} />);
    for (const [name, position] of [
      ["Move left", "left"],
      ["Move right", "right"],
      ["Move down", "bottom"],
    ]) {
      const button = screen.getByRole("button", { name });
      button.focus();
      expect(document.activeElement).toBe(button);
      fireEvent.click(button);
      expect(moveTo).toHaveBeenLastCalledWith({ position });
    }
    expect(moveTo).toHaveBeenCalledTimes(3);
  });
});
