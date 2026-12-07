import { beforeEach, describe, expect, it } from "vitest";

import { useProjectionFocusStore } from "./projectionFocusStore";

describe("projectionFocusStore", () => {
  beforeEach(() => {
    useProjectionFocusStore.setState({
      focusSet: new Set(),
      mode: "off",
      version: 0,
    });
    // Reset the module-level per-source map so versions start deterministic.
    useProjectionFocusStore.getState().clearAllSources();
    useProjectionFocusStore.setState({ version: 0 });
  });

  it("stores a focus set and bumps version", () => {
    useProjectionFocusStore
      .getState()
      .setFocus(new Set(["a", "b"]), "dim");

    const state = useProjectionFocusStore.getState();
    expect(state.mode).toBe("dim");
    expect([...state.focusSet].sort()).toEqual(["a", "b"]);
    expect(state.version).toBe(1);
  });

  it("clears active focus and bumps version", () => {
    useProjectionFocusStore
      .getState()
      .setFocus(new Set(["a", "b"]), "dim");

    useProjectionFocusStore.getState().clear();

    const state = useProjectionFocusStore.getState();
    expect(state.mode).toBe("off");
    expect(state.focusSet.size).toBe(0);
    expect(state.version).toBe(2);
  });

  it("does not bump version for an identical focus publish", () => {
    useProjectionFocusStore
      .getState()
      .setFocus(new Set(["a", "b"]), "dim");

    useProjectionFocusStore
      .getState()
      .setFocus(new Set(["b", "a"]), "dim");

    const state = useProjectionFocusStore.getState();
    expect(state.version).toBe(1);
    expect([...state.focusSet].sort()).toEqual(["a", "b"]);
  });

  it("does not bump version when already clear", () => {
    useProjectionFocusStore.getState().clear();

    expect(useProjectionFocusStore.getState().version).toBe(0);
  });

  it("handles hide mode and prioritizes hide over dim when both exist", () => {
    useProjectionFocusStore.getState().setFocusSource("global", new Set(["a", "b"]), "dim");
    expect(useProjectionFocusStore.getState().mode).toBe("dim");

    useProjectionFocusStore.getState().setFocusSource("row-1", new Set(["b", "c"]), "hide");

    const state = useProjectionFocusStore.getState();
    expect(state.mode).toBe("hide");
    expect([...state.focusSet].sort()).toEqual(["a", "b", "c"]);

    useProjectionFocusStore.getState().clearSource("row-1");

    const fallbackState = useProjectionFocusStore.getState();
    expect(fallbackState.mode).toBe("dim");
    expect([...fallbackState.focusSet].sort()).toEqual(["a", "b"]);
  });
});
