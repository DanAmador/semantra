// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { anchorSelector, isAnchorOnScreen, TOUR_ANCHOR_ATTR, TOUR_FOLDED_ATTR, tourAnchorProps } from "./tourAnchors";

import type { TourAnchorKey } from "@/entities/query/model/querySequence";


/**
 * A Record over the full key union, not a hand-picked array: if a future key
 * is added to `TourAnchorKey` without a matching entry here, this file fails
 * to typecheck (missing property) rather than silently skipping that key's
 * selector at runtime.
 */
const ALL_ANCHOR_KEYS: Record<TourAnchorKey, true> = {
  canvas: true,
  "command-palette": true,
  "scene-queries-panel": true,
  filmstrip: true,
  filters: true,
  "group-control": true,
  "layout-presets": true,
  "blueprint-toggle": true,
  datasets: true,
  share: true,
  "inspector-panel": true,
  "datasets-panel": true,
};

describe("anchorSelector", () => {
  it.each(Object.keys(ALL_ANCHOR_KEYS) as TourAnchorKey[])(
    "resolves %s to its own data-attribute selector",
    (key) => {
      // Each expectation is built from `key` itself, not copy-pasted, so a stub
      // that returns one constant selector for every key still fails here.
      expect(anchorSelector(key)).toBe(`[${TOUR_ANCHOR_ATTR}="${key}"], [${TOUR_FOLDED_ATTR}~="${key}"]`);
    },
  );
});

// R35: a control folded into the toolbar's overflow is found by the ⋯ button, which lists its anchors.
describe("anchorSelector with folded controls", () => {
  const draw = (html: string): HTMLElement => {
    const root = document.createElement("div");
    root.innerHTML = html;
    return root;
  };

  it("matches the control itself, or the overflow naming it in data-tour-folded", () => {
    expect(anchorSelector("share")).toBe('[data-tour-anchor="share"], [data-tour-folded~="share"]');
    const folded = draw('<button data-tour-folded="share blueprint-toggle">More actions</button>');
    expect(folded.querySelector(anchorSelector("share"))?.textContent).toBe("More actions");
    expect(folded.querySelector(anchorSelector("blueprint-toggle"))?.textContent).toBe("More actions");
    const direct = draw('<button data-tour-anchor="share">Share</button>');
    expect(direct.querySelector(anchorSelector("share"))?.textContent).toBe("Share");
  });

  it("does not match an overflow that holds other things, nor a key that merely contains the word", () => {
    const folded = draw('<button data-tour-folded="share blueprint-toggle">More actions</button>');
    expect(folded.querySelector(anchorSelector("datasets"))).toBeNull();
    expect(folded.querySelector(anchorSelector("blueprint"as never))).toBeNull();
  });

  it("is on screen when only the overflow is drawn", () => {
    const root = draw('<button data-tour-folded="share">More actions</button>');
    root.querySelector("button")!.getBoundingClientRect = () => new DOMRect(0, 0, 32, 32);
    expect(isAnchorOnScreen("share", root)).toBe(true);
  });
});

describe("tourAnchorProps", () => {
  it("produces a spreadable data-attribute object keyed by the anchor key", () => {
    expect(tourAnchorProps("canvas")).toEqual({ [TOUR_ANCHOR_ATTR]: "canvas" });
  });
});

describe("isAnchorOnScreen", () => {
  const host = (rect: { width: number; height: number } | null): HTMLElement => {
    const root = document.createElement("div");
    if (rect) {
      const element = document.createElement("button");
      element.setAttribute(TOUR_ANCHOR_ATTR, "share");
      element.getBoundingClientRect = () => new DOMRect(0, 0, rect.width, rect.height);
      root.append(element);
    }
    return root;
  };

  it("is false when nothing carries the anchor", () => {
    expect(isAnchorOnScreen("share", host(null))).toBe(false);
  });

  // Phones fold Share into the View menu: the button stays mounted, drawn at zero size.
  it("is false for a mounted element that is not drawn", () => {
    expect(isAnchorOnScreen("share", host({ width: 0, height: 0 }))).toBe(false);
  });

  it("is true for a drawn element", () => {
    expect(isAnchorOnScreen("share", host({ width: 60, height: 32 }))).toBe(true);
  });
});
