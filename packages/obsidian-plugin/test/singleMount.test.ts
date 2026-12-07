// eslint-disable-next-line import/no-unresolved -- packages/web runs these tests and has vitest
import { describe, expect, it } from "vitest";

import { createMountSlot, planMount, PLACEHOLDER_COPY } from "../src/host/singleMount";

describe("one live Semantra mount per plugin load (F1)", () => {
  it("lets one view hold the mount until it lets go, and no other view take it meanwhile", () => {
    const slot = createMountSlot<string>();
    expect(slot.holder()).toBeNull();
    expect(slot.claim("first")).toBe(true);
    expect(slot.claim("first")).toBe(true);
    expect(slot.claim("second")).toBe(false);
    slot.release("second");
    expect(slot.holder()).toBe("first");
    slot.release("first");
    expect(slot.holder()).toBeNull();
    expect(slot.claim("second")).toBe(true);
  });

  it("mounts in the main window when no other view holds the mount, and shows a placeholder otherwise", () => {
    expect(planMount({ inMainWindow: true, heldElsewhere: false })).toBe("mount");
    expect(planMount({ inMainWindow: true, heldElsewhere: true })).toBe("elsewhere");
    expect(planMount({ inMainWindow: false, heldElsewhere: false })).toBe("popout");
    expect(planMount({ inMainWindow: false, heldElsewhere: true })).toBe("popout");
  });

  it("words each placeholder for where it is, with no em dash", () => {
    expect(PLACEHOLDER_COPY.elsewhere).toBe("Semantra is open in another tab.");
    expect(PLACEHOLDER_COPY.popout).toBe("Semantra runs in the main window.");
    expect(PLACEHOLDER_COPY.goTo).toBe("Go to it");
    expect(Object.values(PLACEHOLDER_COPY).join(" ")).not.toContain("—");
  });
});
