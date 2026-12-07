import { describe, expect, it } from "vitest";

import { revealTileInStrip } from "./revealTileInStrip";

const rect = (left: number, right: number) => ({ left, right }) as DOMRect;

const strip = (scrollLeft: number, left: number, right: number) => ({
  scrollLeft,
  getBoundingClientRect: () => rect(left, right),
});

const tileIn = (scroller: ReturnType<typeof strip> | null, left: number, right: number) =>
  ({
    closest: () => scroller,
    getBoundingClientRect: () => rect(left, right),
  }) as unknown as Element;

// Review M7: `scrollIntoView` also scrolls every clipping ancestor, hidden
// overflow included. This moves the strip's own `scrollLeft` and nothing else.
describe("revealTileInStrip", () => {
  it("scrolls right just far enough to show a tile past the strip's right edge", () => {
    const scroller = strip(100, 0, 500);
    revealTileInStrip(tileIn(scroller, 520, 672));
    expect(scroller.scrollLeft).toBe(272);
  });

  it("scrolls left just far enough to show a tile before the strip's left edge", () => {
    const scroller = strip(100, 40, 540);
    revealTileInStrip(tileIn(scroller, 10, 162));
    expect(scroller.scrollLeft).toBe(70);
  });

  it("leaves the strip alone when the tile is already fully visible", () => {
    const scroller = strip(100, 0, 500);
    revealTileInStrip(tileIn(scroller, 50, 202));
    expect(scroller.scrollLeft).toBe(100);
  });

  // The Timeline Panel in a side group lays its steps in a column (scene-ux §3.2): it scrolls down.
  describe("in a column", () => {
    const box = (top: number, bottom: number) => ({ left: 0, right: 200, top, bottom }) as DOMRect;
    const column = (scrollTop: number, top: number, bottom: number) => ({
      scrollLeft: 0,
      scrollTop,
      getBoundingClientRect: () => box(top, bottom),
    });
    const tileAt = (scroller: ReturnType<typeof column>, top: number, bottom: number) =>
      ({ closest: () => scroller, getBoundingClientRect: () => box(top, bottom) }) as unknown as Element;

    it("scrolls up just far enough to show a tile above the column's top", () => {
      const scroller = column(100, 40, 400);
      revealTileInStrip(tileAt(scroller, 10, 102));
      expect(scroller.scrollTop).toBe(70);
      expect(scroller.scrollLeft).toBe(0);
    });

    it("scrolls down just far enough to show a tile below the column's bottom", () => {
      const scroller = column(100, 0, 400);
      revealTileInStrip(tileAt(scroller, 380, 472));
      expect(scroller.scrollTop).toBe(172);
      expect(scroller.scrollLeft).toBe(0);
    });

    it("leaves the column alone when the tile is already fully visible", () => {
      const scroller = column(100, 0, 400);
      revealTileInStrip(tileAt(scroller, 50, 142));
      expect(scroller.scrollTop).toBe(100);
    });
  });

  it("does nothing outside a filmstrip scroller", () => {
    expect(() => revealTileInStrip(tileIn(null, 520, 672))).not.toThrow();
  });
});
