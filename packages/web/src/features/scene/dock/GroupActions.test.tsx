// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DockviewReact, type DockviewApi, type IDockviewHeaderActionsProps } from "dockview-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DOCK_THEME } from "./dockTheme";
import { GroupActions } from "./GroupActions";
import { ensureSceneGroup } from "./loadLayout";
import { SCENE_PANEL_ID } from "./panelIds";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const makeProps = (overrides?: {
  close?: () => void;
  moveTo?: (opts: { position: string }) => void;
  addFloatingGroup?: (group: unknown) => void;
  maximize?: () => void;
  exitMaximizedGroup?: () => void;
  maximized?: boolean;
  locationType?: string;
  panels?: Array<{ id: string }>;
}) => {
  let location = overrides?.locationType ?? "grid";
  const locationListeners: Array<() => void> = [];
  const close = overrides?.close ?? vi.fn();
  const moveTo = overrides?.moveTo ?? vi.fn();
  const maximize = overrides?.maximize ?? vi.fn();
  const exitMaximizedGroup = overrides?.exitMaximizedGroup ?? vi.fn();
  const group = {
    panels: overrides?.panels ?? [{ id: "hierarchy-explorer" }],
    activePanel: { api: { close } },
    api: {
      onDidActivePanelChange: () => ({ dispose() {} }),
      moveTo,
      maximize,
    },
  };
  const addFloatingGroup =
    overrides?.addFloatingGroup ??
    vi.fn(() => {
      location = "floating";
      locationListeners.forEach((listener) => listener());
    });
  const props = {
    api: {
      get location() {
        return { type: location };
      },
      onDidLocationChange: (listener: () => void) => {
        locationListeners.push(listener);
        return { dispose() {} };
      },
    },
    containerApi: {
      addFloatingGroup,
      hasMaximizedGroup: () => overrides?.maximized ?? false,
      exitMaximizedGroup,
    },
    group,
  } as unknown as IDockviewHeaderActionsProps;
  return { props, group, close, moveTo, addFloatingGroup, maximize, exitMaximizedGroup };
};

describe("GroupActions bar (ui-audit/328)", () => {
  it("renders only the 32 px Panel actions menu button and Close Panel button on the bar", () => {
    const { props } = makeProps();
    render(<GroupActions {...props} />);
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Panel actions",
      "Close Panel",
    ]);
    for (const button of buttons) {
      expect(button.className).toContain("h-8");
      expect(button.className).toContain("w-8");
    }
    expect(buttons[0].getAttribute("aria-haspopup")).toBe("menu");
  });

  it("renders nothing on an edge group", () => {
    const { props } = makeProps({ locationType: "edge" });
    const { container } = render(<GroupActions {...props} />);
    expect(container.firstChild).toBeNull();
  });

  it("closes the active Panel from the keyboard-focusable Close Panel button", () => {
    const { props, close } = makeProps();
    render(<GroupActions {...props} />);
    const button = screen.getByRole("button", { name: "Close Panel" });
    expect(button.tagName).toBe("BUTTON");
    expect(button.getAttribute("type")).toBe("button");
    expect(button.tabIndex).toBe(0);
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("GroupActions menu and keyboard interaction (ui-audit/328)", () => {
  it("opens from the keyboard, lists Float, the three moves and Maximise (no pop-out), and closes on Escape", () => {
    const { props } = makeProps();
    render(<GroupActions {...props} />);
    const trigger = screen.getByRole("button", { name: "Panel actions" });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Float",
      "Move left",
      "Move right",
      "Move down",
      "Maximise",
    ]);

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("floats Scene Queries via the menu, then docks it on the left, its own side", () => {
    const { props, group, addFloatingGroup, moveTo } = makeProps({
      panels: [{ id: "hierarchy-explorer" }],
    });
    render(<GroupActions {...props} />);
    const trigger = screen.getByRole("button", { name: "Panel actions" });

    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Float" }));
    expect(addFloatingGroup).toHaveBeenCalledWith(group);
    expect(screen.queryByRole("menu")).toBeNull();

    // Once floating, the menu offers Dock instead of Float and omits Maximise.
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Dock",
      "Move left",
      "Move right",
      "Move down",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Dock" }));
    expect(moveTo).toHaveBeenCalledWith({ position: "left" });
  });

  it("moves the group left, right and down, and maximises/restores from the keyboard-opened menu", () => {
    const { props, moveTo, maximize } = makeProps();
    render(<GroupActions {...props} />);
    const trigger = screen.getByRole("button", { name: "Panel actions" });

    for (const [label, position] of [
      ["Move left", "left"],
      ["Move right", "right"],
      ["Move down", "bottom"],
    ]) {
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
      fireEvent.click(screen.getByRole("menuitem", { name: label }));
      expect(moveTo).toHaveBeenLastCalledWith({ position });
    }
    expect(moveTo).toHaveBeenCalledTimes(3);

    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Maximise" }));
    expect(maximize).toHaveBeenCalledOnce();
  });

  it("offers Restore when the group is already maximised", () => {
    const { props, exitMaximizedGroup } = makeProps({ maximized: true });
    render(<GroupActions {...props} />);
    const trigger = screen.getByRole("button", { name: "Panel actions" });

    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: "Restore" }));
    expect(exitMaximizedGroup).toHaveBeenCalledOnce();
  });

  it("in a real DockviewReact, Maximise updates the menu to Restore and Restore exits maximised mode", () => {
    let dockApi: DockviewApi | null = null;
    const Stub = () => <div />;
    const components = { [SCENE_PANEL_ID]: Stub, datasets: Stub };

    render(
      <div style={{ width: 800, height: 600 }}>
        <DockviewReact
          theme={DOCK_THEME}
          components={components}
          rightHeaderActionsComponent={GroupActions}
          onReady={({ api }) => {
            dockApi = api;
            ensureSceneGroup(api);
            api.addPanel({
              id: "datasets",
              component: "datasets",
              title: "Datasets",
              position: { direction: "left" },
            });
          }}
        />
      </div>,
    );

    expect(dockApi).not.toBeNull();
    const api = dockApi!;
    expect(api.hasMaximizedGroup()).toBe(false);

    const trigger = screen.getByRole("button", { name: "Panel actions" });
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.queryByRole("menuitem", { name: "Restore" })).toBeNull();

    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Maximise" }));
    });
    expect(api.hasMaximizedGroup()).toBe(true);

    // Reopening the menu in the same mounted group now offers Restore and actually restores it.
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.queryByRole("menuitem", { name: "Maximise" })).toBeNull();

    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Restore" }));
    });
    expect(api.hasMaximizedGroup()).toBe(false);

    // Reopening once more offers Maximise again.
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(screen.getByRole("menuitem", { name: "Maximise" })).toBeTruthy();
  });
});
