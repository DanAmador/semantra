// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./useInspectedNodeDetails", () => ({
  useInspectedNodeDetails: () => ({ selectedNodes: [], activeNode: null }),
}));

import { NodeDetailsPanel } from "./NodeDetailsPanel";

beforeEach(() => {
  // BasePanel reads a media query and measures itself; jsdom has neither matchMedia nor ResizeObserver.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("NodeDetailsPanel with nothing selected (spec R12)", () => {
  it("stays open with its empty state instead of closing", () => {
    render(<NodeDetailsPanel panelId="node-details" />);
    expect(screen.queryByText(/Nothing selected/)).toBeNull();
    // Words only where they act: no caption telling the person to select a node.
    expect(screen.queryByText("Select a node to inspect it")).toBeNull();
  });

  // The Inspector beat spotlights the Panel before any node is selected (R20).
  it("carries the tour anchor even when empty", () => {
    const { container } = render(<NodeDetailsPanel panelId="node-details" />);
    expect(container.querySelector('[data-tour-anchor="inspector-panel"]')).not.toBeNull();
  });
});
