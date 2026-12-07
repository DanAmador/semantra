// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GestureHint } from "./GestureHint";
import { GESTURE_HINT_DISMISSED_KEY, GESTURE_HINT_TOP_OFFSET_PX, gestureHintCopy } from "./gestureHintModel";

import { FULL_FIT, SceneFitProvider, fitForSize, fitForWidth } from "@/features/shell/zones/sceneFit";
import { useSimulationConfigStore } from "@/shared/store/simulationConfigStore";
import { TOAST_BOTTOM_OFFSET_PX } from "@/shared/ui/primitives/sonner";

const sceneHasNodes = vi.hoisted(() => ({ value: true }));
vi.mock("@/features/shell/model/useSceneHasNodes", () => ({
  useSceneHasNodes: () => sceneHasNodes.value,
}));
const pointer = vi.hoisted(() => ({ value: "fine" as "fine" | "coarse" }));
vi.mock("@/shared/hooks/usePointerCapability", () => ({
  usePointerCapability: () => pointer.value,
}));

const initialDimensionality = useSimulationConfigStore.getState().dimensionality;

const FULL_3D =
  "Drag to orbit · Right-drag to pan · Scroll to zoom · Double-click to focus · Esc steps back";

describe("GestureHint (#83)", () => {
  beforeEach(() => {
    sceneHasNodes.value = true;
    pointer.value = "fine";
    window.localStorage.clear();
    act(() => useSimulationConfigStore.getState().setDimensionality(3));
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
    act(() => useSimulationConfigStore.getState().setDimensionality(initialDimensionality));
  });

  it("names orbit and right-drag pan in 3D, with the full line in a Scene of 80 rem (scene-ux R3)", () => {
    render(
      <SceneFitProvider value={FULL_FIT}>
        <GestureHint />
      </SceneFitProvider>,
    );
    expect(screen.getByRole("note").textContent).toBe(FULL_3D);
  });

  it("keeps a short line in a Scene under 80 rem, short enough for one line in a 60 rem Scene", () => {
    render(
      <SceneFitProvider value={fitForWidth(60)}>
        <GestureHint />
      </SceneFitProvider>,
    );
    expect(screen.getByRole("note").textContent).toBe(gestureHintCopy(3).short);
    // About 5.5px a character at 11px, in a 390px column (the bottom-left zone's width) less its 44px of chrome.
    for (const dims of [2, 3] as const) {
      expect(gestureHintCopy(dims).short.length * 5.5 + 44).toBeLessThanOrEqual(390);
    }
  });

  it("says a drag pans in 2D, where rotation is locked", () => {
    render(<GestureHint />);
    act(() => useSimulationConfigStore.getState().setDimensionality(2));
    expect(screen.getByText(gestureHintCopy(2).full)).toBeTruthy();
    expect(screen.queryByText(/orbit/)).toBeNull();
  });

  it("uses touch wording on a coarse pointer, with no mouse buttons in it", () => {
    pointer.value = "coarse";
    render(<GestureHint />);
    expect(screen.getByRole("note", { name: "Touch controls" })).toBeTruthy();
    expect(screen.getAllByText(/Pinch to zoom/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Right-drag|Scroll|click/)).toBeNull();
  });

  it("is not shown in a Scene under 48 rem wide (scene-ux R3)", () => {
    render(
      <SceneFitProvider value={fitForWidth(40)}>
        <GestureHint />
      </SceneFitProvider>,
    );
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("is not shown in a short Scene, under 32 rem tall (scene-ux R8)", () => {
    render(
      <SceneFitProvider value={fitForSize(100, 30)}>
        <GestureHint />
      </SceneFitProvider>,
    );
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("stays hidden on an empty scene, with nothing to move around", () => {
    sceneHasNodes.value = false;
    render(<GestureHint />);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("dismisses, and stays dismissed for this viewer on the next visit", () => {
    render(<GestureHint />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss the controls hint" }));
    expect(screen.queryByRole("note")).toBeNull();
    expect(window.localStorage.getItem(GESTURE_HINT_DISMISSED_KEY)).toBe("1");

    cleanup();
    render(<GestureHint />);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("still renders and dismisses when browser storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    render(<GestureHint />);
    expect(screen.getByRole("note")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss the controls hint" }));
    expect(screen.queryByRole("note")).toBeNull();
  });
});

// #110 M6: the import toast (`features/datasets/ui/announceImported.ts`) and this
// hint both sit bottom-left. jsdom doesn't run layout, so this doesn't measure real
// boxes — it reconciles the two constants each side derives its own box from, so a
// change to either one that breaks the clearance fails loudly instead of silently.
describe("clears the import toast (#110 M6)", () => {
  it("keeps the toast's bottom offset above the hint's top edge, with margin", () => {
    expect(TOAST_BOTTOM_OFFSET_PX).toBeGreaterThan(GESTURE_HINT_TOP_OFFSET_PX);
  });
});
