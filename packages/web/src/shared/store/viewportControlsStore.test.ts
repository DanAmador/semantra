import { beforeEach, describe, expect, it } from "vitest";

import { useViewportControlsStore } from "./viewportControlsStore";

/** The `power` dial rides the existing serialize()/hydrate() contract, not a zustand `persist` middleware. Default OFF. */
describe("viewportControlsStore power dial (UX5-M2)", () => {
  beforeEach(() => {
    useViewportControlsStore.setState({
      hoverHighlightDirection: "both",
      power: false,
    });
  });

  it("defaults power to false (streamline)", () => {
    expect(useViewportControlsStore.getState().power).toBe(false);
  });

  it("setPower flips the flag", () => {
    useViewportControlsStore.getState().setPower(true);
    expect(useViewportControlsStore.getState().power).toBe(true);

    useViewportControlsStore.getState().setPower(false);
    expect(useViewportControlsStore.getState().power).toBe(false);
  });

  it("serialize() includes power alongside the existing settings", () => {
    useViewportControlsStore.getState().setPower(true);
    expect(useViewportControlsStore.getState().serialize()).toEqual({
      hoverHighlightDirection: "both",
      power: true,
    });
  });

  it("hydrate() restores power from a persisted settings object", () => {
    useViewportControlsStore.getState().hydrate({
      hoverHighlightDirection: "out",
      power: true,
    });
    expect(useViewportControlsStore.getState().power).toBe(true);
    expect(useViewportControlsStore.getState().hoverHighlightDirection).toBe(
      "both"
    );
  });

  it("hydrate() defaults power to false when settings omit it (legacy doc tolerate-on-read)", () => {
    useViewportControlsStore.getState().setPower(true);
    useViewportControlsStore.getState().hydrate({
      hoverHighlightDirection: "in",
    } as never);
    expect(useViewportControlsStore.getState().power).toBe(false);
  });

  it("hydrate(undefined) resets power to the default", () => {
    useViewportControlsStore.getState().setPower(true);
    useViewportControlsStore.getState().hydrate();
    expect(useViewportControlsStore.getState().power).toBe(false);
  });
});
