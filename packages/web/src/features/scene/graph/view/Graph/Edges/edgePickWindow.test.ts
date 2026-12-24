import { describe, expect, it } from "vitest";

import { clearlyNearestSlot } from "./edgePickWindow";

/** Links as straight lines through the window: `x = at` upright, three pixels wide. */
const uprights = (...at: number[]) => (dx: number) => {
  const slot = at.findIndex((x) => Math.abs(dx - x) <= 1);
  return slot < 0 ? null : slot + 1;
};

describe("clearlyNearestSlot", () => {
  it("takes the one link on the cursor, or a few pixels off it", () => {
    expect(clearlyNearestSlot(uprights(0))).toBe(1);
    expect(clearlyNearestSlot(uprights(4))).toBe(1);
  });

  it("takes none when the only link is farther off", () => {
    expect(clearlyNearestSlot(uprights(6))).toBeNull();
    expect(clearlyNearestSlot(uprights())).toBeNull();
  });

  it("takes none between two links about as near", () => {
    expect(clearlyNearestSlot(uprights(-2, 3))).toBeNull();
    expect(clearlyNearestSlot(uprights(0, 5))).toBeNull();
  });

  it("takes the link on the cursor when the next is well away", () => {
    expect(clearlyNearestSlot(uprights(0, 8))).toBe(1);
    expect(clearlyNearestSlot(uprights(8, 0))).toBe(2);
  });
});
