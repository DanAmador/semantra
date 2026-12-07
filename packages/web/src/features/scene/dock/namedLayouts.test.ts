import { describe, expect, it } from "vitest";

import { startingLayout, THIN_BELOW_PX } from "./namedLayouts";

describe("startingLayout", () => {
  it("opens the Layout this browser chose last", () => {
    expect(startingLayout({ active: "query", width: 1400, staticMode: false })).toBe("query");
  });
  it("opens Thin in a narrow pane when none was chosen, else Explore", () => {
    expect(startingLayout({ active: null, width: THIN_BELOW_PX - 1, staticMode: false })).toBe("thin");
    expect(startingLayout({ active: null, width: THIN_BELOW_PX, staticMode: false })).toBe("explore");
  });
  // F8: a stored name this build does not know is not a Layout.
  it("treats a stored Layout name this build does not know as none chosen", () => {
    expect(startingLayout({ active: "gone" as never, width: 1400, staticMode: false })).toBe("explore");
    expect(startingLayout({ active: "gone" as never, width: THIN_BELOW_PX - 1, staticMode: false })).toBe("thin");
  });
  it("opens the static demo in Explore whatever was kept, unless narrow (R10)", () => {
    expect(startingLayout({ active: "inspect", width: 1400, staticMode: true })).toBe("explore");
    expect(startingLayout({ active: "inspect", width: 800, staticMode: true })).toBe("thin");
  });
  it("opens the Layout the host asks for every time, whatever was chosen before (plugin spec §3)", () => {
    expect(startingLayout({ active: null, width: 1400, staticMode: true, hostLayout: "thin" })).toBe("thin");
    expect(startingLayout({ active: "query", width: 1400, staticMode: true, hostLayout: "thin" })).toBe("thin");
    expect(startingLayout({ active: "query", width: 1400, staticMode: false, hostLayout: "thin" })).toBe("thin");
    expect(startingLayout({ active: "query", width: 1400, staticMode: false })).toBe("query");
    expect(startingLayout({ active: null, width: 1400, staticMode: false })).toBe("explore");
  });
});
