import { describe, expect, it } from "vitest";

import { SINK_GAP, staggeredColumns } from "./staggeredColumns";

const COUNTS = Array.from({ length: 11 }, (_, index) => index + 2);
/** What a Fit has for the sinks in a 300 x 800 pane. */
const PANE = { width: 150, height: 560 };

describe("staggeredColumns", () => {
  it.each(COUNTS)("keeps %i discs clear of each other, and their names on lines of their own", (count) => {
    const spots = staggeredColumns(count, 1, PANE);
    const width = Math.max(...spots.map(({ right }) => right)) - Math.min(...spots.map(({ right }) => right)) + 2;
    const height = spots[0]!.up - spots.at(-1)!.up + 2;
    const scale = Math.min(PANE.width / width, PANE.height / height);
    spots.forEach((a, i) => {
      for (const b of spots.slice(i + 1)) {
        expect(Math.hypot(a.right - b.right, a.up - b.up)).toBeGreaterThanOrEqual(2 * SINK_GAP - 1e-6);
        // A name is 22 px high.
        expect((a.up - b.up) * scale).toBeGreaterThan(26);
      }
    });
  });

  it("fills a tall pane from top to bottom", () => {
    const spots = staggeredColumns(6, 1, PANE);
    const width = 2 * Math.abs(spots[0]!.right) + 2;
    const height = spots[0]!.up - spots.at(-1)!.up + 2;
    expect((height / width) * PANE.width).toBeGreaterThan(0.95 * PANE.height);
    expect(spots.map(({ right }) => Math.sign(right))).toEqual([-1, 1, -1, 1, -1, 1]);
  });
});
