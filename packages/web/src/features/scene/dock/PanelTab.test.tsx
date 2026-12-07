import { describe, expect, it } from "vitest";

import { tabsFit, tabIcon, TAB_TITLES } from "./tabTitles";

describe("a Panel's tab is never cut mid-word (237)", () => {
  it("at 240 px with three tabs the words give way to icons", () => {
    expect(tabsFit(240, ["Inspector", "Queries", "Datasets"])).toBe(false);
  });
  it("a wide enough group keeps the words", () => {
    expect(tabsFit(420, ["Inspector", "Queries", "Datasets"])).toBe(true);
  });
  it("every Panel has an icon, and an unknown one the generic icon", () => {
    expect(tabIcon("datasets")).toBeDefined();
    expect(tabIcon("some-private-pack")).toBeDefined();
    expect(TAB_TITLES["connector-library"]).toBe("Library");
  });
});
