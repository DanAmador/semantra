import { describe, expect, it } from "vitest";

import { foldedTourKeys, toolbarItems } from "./toolbarItems";

import { fitForWidth } from "@/features/shell/zones/sceneFit";

const DESKTOP = { account: true, phone: false };
const PHONE = { account: true, phone: true };

/**
 * Ticket quiet-scene/132: the bar is the palette's button, Group, Order by, View and Share, and the
 * ⋯ always stands last, holding Fit, Redo, Undo (a phone has it on the bar), the shortcuts and the
 * account, and whatever the Scene's width folded off the bar. The Workspace menu is the strip's.
 */
describe("toolbarItems: the bar at 1440 x 900 (a Scene alone is about 88 rem wide)", () => {
  const wide = toolbarItems(fitForWidth(88), DESKTOP);

  it("is the palette's button, Group, Order by, Blueprint, View and Share, then the overflow", () => {
    expect(wide.layout).toEqual(["palette", "group", "order", "blueprint", "view", "share", "overflow"]);
  });

  it("holds everything else one step away: in the overflow (Undo is a key on a desktop), View or the Workspace menu", () => {
    expect(wide.overflow).toEqual(["undo", "redo", "fit", "shortcuts", "account"]);
    const ids = [...wide.bar, ...wide.overflow] as string[];
    for (const moved of ["save", "capture", "labels", "dimensions", "queries", "datasets", "workspace", "timeline"]) {
      expect(ids).not.toContain(moved);
    }
  });
});

describe("toolbarItems: the table of spec §2", () => {
  it("at 17.25 rem (Obsidian Thin) the bar has only Group and View and the overflow holds the rest, the palette first", () => {
    expect(toolbarItems(fitForWidth(17.25), DESKTOP)).toEqual({
      bar: [],
      overflow: ["palette", "share", "order", "blueprint", "undo", "redo", "fit", "shortcuts", "account"],
      layout: ["group", "view", "overflow"],
    });
  });

  // A phone keeps Undo on the bar from undoOnBar (25 rem): it has no Cmd-Z.
  it("keeps Undo on a phone's bar from 25 rem and in the overflow elsewhere", () => {
    const phone = toolbarItems(fitForWidth(27.35), PHONE);
    expect(phone.layout).toEqual(["palette", "undo", "group", "view", "overflow"]);
    expect(phone.overflow).toEqual(["share", "order", "blueprint", "redo", "fit", "shortcuts", "account"]);
    expect(toolbarItems(fitForWidth(24.9), PHONE).bar).not.toContain("undo");
    expect(toolbarItems(fitForWidth(24.9), PHONE).overflow).toContain("undo");
    expect(toolbarItems(fitForWidth(60), DESKTOP).bar).not.toContain("undo");
  });

  it("folds Share under 33 rem and Order by under 27.5 rem, to rows in that order", () => {
    expect(toolbarItems(fitForWidth(32.9), DESKTOP).overflow.slice(0, 2)).toEqual(["share", "undo"]);
    expect(toolbarItems(fitForWidth(33), DESKTOP).bar).toContain("share");
    const thin = toolbarItems(fitForWidth(27.4), DESKTOP);
    expect(thin.bar).not.toContain("order");
    expect(thin.overflow.indexOf("share")).toBeLessThan(thin.overflow.indexOf("order"));
    const wide = toolbarItems(fitForWidth(27.5), DESKTOP);
    expect(wide.overflow).not.toContain("order");
    expect(wide.layout.indexOf("order")).toBe(wide.layout.indexOf("group") + 1);
  });

  // Ticket 073: the palette's button folds under paletteOnBar (20 rem), to the overflow's first row.
  it("folds the command palette's button under 20 rem, and only there", () => {
    expect(toolbarItems(fitForWidth(19.9), DESKTOP).overflow[0]).toBe("palette");
    expect(toolbarItems(fitForWidth(19.9), DESKTOP).bar).not.toContain("palette");
    expect(toolbarItems(fitForWidth(20), DESKTOP).bar[0]).toBe("palette");
    expect(toolbarItems(fitForWidth(20), DESKTOP).overflow).not.toContain("palette");
  });

  it("has no account in either list in the static demo", () => {
    const demo = { account: false, phone: false };
    expect(toolbarItems(fitForWidth(90), demo).overflow).not.toContain("account");
    expect(toolbarItems(fitForWidth(30), demo).overflow).not.toContain("account");
  });

  it("never lists Group or View as an item: they never fold", () => {
    for (const rem of [11, 17.25, 27.1, 90]) {
      const { bar, overflow, layout } = toolbarItems(fitForWidth(rem), DESKTOP);
      expect([...bar, ...overflow]).not.toContain("group");
      expect([...bar, ...overflow]).not.toContain("view");
      expect(layout).toContain("group");
      expect(layout).toContain("view");
    }
  });

  it("always has the overflow button, last: Fit, Redo and the shortcuts are in it at every width", () => {
    for (const rem of [11, 30, 90]) {
      const { layout, overflow } = toolbarItems(fitForWidth(rem), DESKTOP);
      expect(layout.at(-1)).toBe("overflow");
      expect(overflow).toEqual(expect.arrayContaining(["redo", "fit", "shortcuts"]));
    }
  });
});

describe("foldedTourKeys (spec R35)", () => {
  it("names the anchor of every folded control that has one", () => {
    expect(foldedTourKeys(["fit", "share", "order"])).toBe("share");
    // Ticket 073: the tour's "Everything here is a query" beat points at the ⋯ when the palette's button folded.
    expect(foldedTourKeys(["palette", "share"])).toBe("command-palette share");
    expect(foldedTourKeys(["fit", "redo"])).toBeUndefined();
    expect(foldedTourKeys([])).toBeUndefined();
  });
});
