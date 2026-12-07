// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ShortcutsCheatsheet } from "./ShortcutsCheatsheet";

import { SCENE_SHORTCUTS } from "@/features/interaction/adapters/sceneShortcuts";
import { useCheatsheetStore } from "@/features/interaction/state/cheatsheetStore";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";

// Controllable in place of the real matchMedia-backed oracle (fix round 1, M3):
// the cheatsheet must read this, not assume a fine pointer.
const pointerCapabilityMock = vi.fn<() => "fine" | "coarse">(() => "fine");
vi.mock("@/shared/hooks/usePointerCapability", () => ({
  usePointerCapability: () => pointerCapabilityMock(),
}));

afterEach(() => {
  cleanup();
  useCheatsheetStore.setState({ isOpen: false });
  useSimulationConfigStore.getState().setDimensionality(3);
  pointerCapabilityMock.mockReturnValue("fine");
});

describe("ShortcutsCheatsheet", () => {
  it("renders nothing when closed", () => {
    render(<ShortcutsCheatsheet />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists every SCENE_SHORTCUTS row once open", () => {
    useCheatsheetStore.setState({ isOpen: true });
    render(<ShortcutsCheatsheet />);

    expect(screen.getByRole("dialog")).toBeTruthy();
    for (const shortcut of SCENE_SHORTCUTS) {
      expect(screen.getByText(shortcut.label)).toBeTruthy();
    }
  });

  // #151: the toolbar's Group control and the `G` key share one row, filed under View
  // alongside the other scene-appearance shortcuts.
  it("files the G (Group on or off) row under View", () => {
    useCheatsheetStore.setState({ isOpen: true });
    render(<ShortcutsCheatsheet />);

    const viewHeading = screen.getByText("View");
    const section = viewHeading.closest("section");
    expect(section).toBeTruthy();
    expect(within(section!).getByText("Group on or off")).toBeTruthy();
    expect(within(section!).getByText("G")).toBeTruthy();
  });

  // Ticket semantra/supernodes/046: the Collapse and Expand keys and clicks are named in the help.
  it("names C and X under View, and the hub and Group name clicks under Mouse and Touch", () => {
    useCheatsheetStore.setState({ isOpen: true });
    const { unmount } = render(<ShortcutsCheatsheet />);
    const section = screen.getByText("View").closest("section")!;
    expect(within(section).getByText("C")).toBeTruthy();
    expect(within(section).getByText("X")).toBeTruthy();
    expect(screen.getByText("Click a hub")).toBeTruthy();
    expect(screen.getByText("Click a Group name")).toBeTruthy();
    unmount();
    pointerCapabilityMock.mockReturnValue("coarse");
    render(<ShortcutsCheatsheet />);
    expect(screen.getByText("Tap a hub")).toBeTruthy();
    expect(screen.getByText("Tap a Group name")).toBeTruthy();
  });

  // Fix round 1, I1: "Drag" must read the live dimensionality, not assume 3D
  // (`useConfigureCameraControls.ts`: left-drag pans in 2D, orbits in 3D).
  describe("mouse gestures (fine pointer)", () => {
    it("in 3D, describes drag as orbit", () => {
      useSimulationConfigStore.getState().setDimensionality(3);
      useCheatsheetStore.setState({ isOpen: true });
      render(<ShortcutsCheatsheet />);

      expect(screen.getByText("Mouse")).toBeTruthy();
      expect(screen.getByText("Orbit around the graph.")).toBeTruthy();
      expect(screen.queryByText("Pan across the graph.")).toBeTruthy(); // right-drag, both modes
      expect(screen.getByText("Zoom in and out.")).toBeTruthy();
      expect(screen.getByText("Focus on whatever is under the pointer.")).toBeTruthy();
      expect(
        screen.getByText("Step back: clears the selection or cancels the current mode.")
      ).toBeTruthy();
    });

    it("in 2D, describes drag as pan instead of orbit", () => {
      useSimulationConfigStore.getState().setDimensionality(2);
      useCheatsheetStore.setState({ isOpen: true });
      render(<ShortcutsCheatsheet />);

      expect(screen.queryByText("Orbit around the graph.")).toBeNull();
      // Both "Drag" and "Right-drag" now read "Pan across the graph." — real
      // duplication, not a bug: `useConfigureCameraControls.ts` wires BOTH
      // buttons to ACTION.TRUCK in 2D.
      expect(screen.getAllByText("Pan across the graph.")).toHaveLength(2);
    });
  });

  // Fix round 1, M3: a coarse/touch-only pointer gets the touch equivalents,
  // never the (actively wrong, since every mouse binding is disabled in
  // touch mode) mouse section.
  describe("touch gestures (coarse pointer)", () => {
    it("shows a Touch section with pinch/double-tap instead of Mouse", () => {
      pointerCapabilityMock.mockReturnValue("coarse");
      useSimulationConfigStore.getState().setDimensionality(3);
      useCheatsheetStore.setState({ isOpen: true });
      render(<ShortcutsCheatsheet />);

      expect(screen.getByText("Touch")).toBeTruthy();
      expect(screen.queryByText("Mouse")).toBeNull();
      expect(screen.getByText("Orbit around the graph.")).toBeTruthy();
      expect(screen.getByText("Zoom in and out.")).toBeTruthy();
      expect(screen.getByText("Focus on whatever is under your finger.")).toBeTruthy();
      expect(screen.queryByText("Focus on whatever is under the pointer.")).toBeNull();
    });

    it("in 2D, the touch drag also reads as pan", () => {
      pointerCapabilityMock.mockReturnValue("coarse");
      useSimulationConfigStore.getState().setDimensionality(2);
      useCheatsheetStore.setState({ isOpen: true });
      render(<ShortcutsCheatsheet />);

      expect(screen.getByText("Pan across the graph.")).toBeTruthy();
      expect(screen.queryByText("Orbit around the graph.")).toBeNull();
    });
  });

  it("closes on Escape, through Radix's own onOpenChange wired to the store's close()", () => {
    useCheatsheetStore.setState({ isOpen: true });
    render(<ShortcutsCheatsheet />);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape", code: "Escape" });

    expect(useCheatsheetStore.getState().isOpen).toBe(false);
  });
});
