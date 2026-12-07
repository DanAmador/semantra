import { describe, expect, it } from "vitest";

import { resolveShouldSuppressContextMenu } from "./resolveShouldSuppressContextMenu";

const base = {
  isCanvas: false,
  cameraDragSuppressing: false,
  contextMenuSuppressed: false,
  pointerType: "mouse",
  multiTouchActive: false,
};

describe("resolveShouldSuppressContextMenu", () => {
  it("a camera drag suppresses a node's own menu (the pan-onto-a-node bug)", () => {
    expect(
      resolveShouldSuppressContextMenu({ ...base, isCanvas: false, cameraDragSuppressing: true })
    ).toBe(true);
  });

  it("a camera drag suppresses the canvas's own menu too", () => {
    expect(
      resolveShouldSuppressContextMenu({ ...base, isCanvas: true, cameraDragSuppressing: true })
    ).toBe(true);
  });

  it("a node never consults the canvas-only suppression window (C1)", () => {
    expect(
      resolveShouldSuppressContextMenu({
        ...base,
        isCanvas: false,
        cameraDragSuppressing: false,
        contextMenuSuppressed: true,
      })
    ).toBe(false);
  });

  it("the canvas does consult that suppression window", () => {
    expect(
      resolveShouldSuppressContextMenu({
        ...base,
        isCanvas: true,
        cameraDragSuppressing: false,
        contextMenuSuppressed: true,
      })
    ).toBe(true);
  });

  it("a multi-touch canvas pointer is suppressed", () => {
    expect(
      resolveShouldSuppressContextMenu({
        ...base,
        isCanvas: true,
        pointerType: "touch",
        multiTouchActive: true,
      })
    ).toBe(true);
  });

  it("a single-touch canvas pointer is not suppressed on that ground alone", () => {
    expect(
      resolveShouldSuppressContextMenu({
        ...base,
        isCanvas: true,
        pointerType: "touch",
        multiTouchActive: false,
      })
    ).toBe(false);
  });

  it("multi-touch on a node is irrelevant (node never reaches that check)", () => {
    expect(
      resolveShouldSuppressContextMenu({
        ...base,
        isCanvas: false,
        pointerType: "touch",
        multiTouchActive: true,
      })
    ).toBe(false);
  });

  it("nothing armed: a plain right-click is never suppressed", () => {
    expect(resolveShouldSuppressContextMenu(base)).toBe(false);
  });
});
