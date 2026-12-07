// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DevOnlyPanelsEffect } from "./DevOnlyPanelsEffect";
import { DEV_ONLY_PANEL_IDS } from "./panelIds";
import { usePhoneSheetStore } from "./phone/phoneSheetStore";

import { useDevModeStore } from "@/shared/config/devMode";

// The phone sheet is the seam's route that needs no dockview: its tabs are the open Panels.
const openTabs = () => usePhoneSheetStore.getState().tabs;
const resetSheet = () => usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });

/** Opens `id` beside Physics as Developer tools allow it (a dev-only Panel opens only with them on). */
const openWithDevTools = (id: string) => {
  useDevModeStore.setState({ devMode: true });
  usePhoneSheetStore.getState().open("physics");
  usePhoneSheetStore.getState().open(id as never);
};

describe("DevOnlyPanelsEffect", () => {
  beforeEach(() => {
    resetSheet();
    usePhoneSheetStore.getState().setMounted(true);
  });
  afterEach(() => {
    cleanup();
    resetSheet();
    useDevModeStore.setState({ devMode: false });
  });

  it.each([...DEV_ONLY_PANEL_IDS])("closes %s, and leaves everyone's Panels, when it mounts with dev mode off (R28)", (id) => {
    openWithDevTools(id);
    useDevModeStore.setState({ devMode: false });
    render(<DevOnlyPanelsEffect />);
    expect(openTabs()).toEqual(["physics"]);
  });

  it.each([...DEV_ONLY_PANEL_IDS])("closes %s when dev mode turns off while it is open", (id) => {
    openWithDevTools(id);
    render(<DevOnlyPanelsEffect />);
    expect(openTabs()).toEqual(["physics", id]);
    act(() => useDevModeStore.setState({ devMode: false }));
    expect(openTabs()).toEqual(["physics"]);
  });
});
