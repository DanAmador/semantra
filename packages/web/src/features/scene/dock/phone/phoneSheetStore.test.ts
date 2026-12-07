import { beforeEach, describe, expect, it } from "vitest";

import { usePhoneSheetStore } from "./phoneSheetStore";

import { useDevModeStore } from "@/shared/config/devMode";

const state = () => usePhoneSheetStore.getState();

describe("phoneSheetStore (spec §10)", () => {
  beforeEach(() => {
    usePhoneSheetStore.setState({ mounted: false, shown: false, tabs: [], active: null });
    // Some cases open a dev-only Panel (Graph Changes); the guard has its own case.
    useDevModeStore.setState({ devMode: true });
  });

  it("open refuses a dev-only Panel while Developer tools are off, and takes it once they are on (F5)", () => {
    useDevModeStore.setState({ devMode: false });
    state().open("seed");
    expect(state()).toMatchObject({ tabs: [], shown: false, active: null });
    useDevModeStore.setState({ devMode: true });
    state().open("seed");
    expect(state()).toMatchObject({ tabs: ["seed"], shown: true, active: "seed" });
    useDevModeStore.setState({ devMode: false });
  });

  it("open adds the tab, makes it active and shows the sheet", () => {
    state().open("node-details");
    expect(state()).toMatchObject({ tabs: ["node-details"], active: "node-details", shown: true });
  });

  it("open of a tab already there only activates it (and shows the sheet)", () => {
    state().open("node-details");
    state().open("physics");
    state().hide();
    state().open("node-details");
    expect(state()).toMatchObject({ tabs: ["node-details", "physics"], active: "node-details", shown: true });
  });

  it("closing the active tab activates the previous one", () => {
    state().open("node-details");
    state().open("physics");
    state().open("graph-changes");
    state().close("graph-changes");
    expect(state()).toMatchObject({ tabs: ["node-details", "physics"], active: "physics", shown: true });
  });

  it("closing the first active tab activates the next one", () => {
    state().open("node-details");
    state().open("physics");
    state().open("node-details");
    state().close("node-details");
    expect(state()).toMatchObject({ tabs: ["physics"], active: "physics", shown: true });
  });

  it("closing a tab behind the active one keeps the active tab", () => {
    state().open("node-details");
    state().open("physics");
    state().close("node-details");
    expect(state()).toMatchObject({ tabs: ["physics"], active: "physics", shown: true });
  });

  it("closing the last tab hides the sheet", () => {
    state().open("node-details");
    state().close("node-details");
    expect(state()).toMatchObject({ tabs: [], active: null, shown: false });
  });

  it("closing a tab that is not open changes nothing", () => {
    state().open("node-details");
    const before = state().tabs;
    state().close("physics");
    expect(state().tabs).toBe(before);
  });

  it("hide keeps the tabs and the active one", () => {
    state().open("node-details");
    state().open("physics");
    state().hide();
    expect(state()).toMatchObject({ tabs: ["node-details", "physics"], active: "physics", shown: false });
  });

  it("setMounted says whether the sheet is on screen to route to", () => {
    state().setMounted(true);
    expect(state().mounted).toBe(true);
    state().setMounted(false);
    expect(state().mounted).toBe(false);
  });
});
