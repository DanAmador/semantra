import { describe, expect, it } from "vitest";

import { FIT_FROM_REM, fitForWidth, type SceneFit } from "./sceneFit";
import { BOTTOM_ROW_CLASS, FOLDED_ICON_CLASS, TOP_ROW_CLASS } from "./sceneZones";

import { STATUS_ICON_BUTTON_SIZE_CLASSES } from "@/features/scene/ui/StatusIconButton";
import { BRAND_MARK_CLASS } from "@/features/shell/brand/BrandMark";
import { STRIP_CLASS } from "@/features/shell/brand/stripStyles";
import { TOOLBAR_BAR_CLASS, TOOLBAR_ICON_BUTTON_CLASS } from "@/features/shell/toolbar/toolbarStyles";
import { SEGMENTED_PILL_ITEM, SEGMENTED_PILL_WRAPPER } from "@/shared/ui/primitives/segmented-pill";

/**
 * The chrome budget (spec §2, §11; CR13): at every step of `FIT_FROM_REM`, the parts of both bars that
 * cannot shrink, plus the gap between them, fit in the step's width. The Workspace's name and the
 * Dataset chips take only what is left.
 *
 * What is derived and what is a table. The box model comes from the chrome's own classes, so a chrome
 * change moves it and fails a step that no longer fits: the icon button's width (`TOOLBAR_ICON_BUTTON_CLASS`),
 * the mark's (`BRAND_MARK_CLASS`), the strip's padding and gap (`STRIP_CLASS`), the toolbar's padding and
 * gap (`TOOLBAR_BAR_CLASS`) and the top row's gap (`TOP_ROW_CLASS`). The widths of drawn words and of
 * the parts that are not yet built to a class (Group's chevron, the account slot, the layout corner)
 * cannot be measured in jsdom, so they are a table of drawn minimums in rem, estimated, to be
 * remeasured live in a browser (as are the BOTTOM numbers below). That part is a table check: it
 * fails when the fit table moves under a bar, not when a word's font does. Update the table with the chrome.
 */

/**
 * A Tailwind spacing token's rem: `w-8` is 2, `px-2` is 0.5, `gap-1` is 0.25 (4 px steps over a 16 px
 * rem), and an arbitrary `min-w-[42px]` is 2.625.
 */
const spacingRem = (classes: string, utility: string): number => {
  const match = new RegExp(`(?:^|\\s)${utility}-(?:(\\d+(?:\\.\\d+)?)|\\[(\\d+(?:\\.\\d+)?)px\\])(?:\\s|$)`).exec(classes);
  if (!match) throw new Error(`no "${utility}-N" in "${classes}"`);
  return match[1] !== undefined ? Number(match[1]) / 4 : Number(match[2]) / 16;
};

/** The phone's tap target (spec CR13): 36 px against 32 on a desktop, the toolbar's coarse-pointer width. */
const PHONE_BUTTON_REM = spacingRem(TOOLBAR_ICON_BUTTON_CLASS, "\\[@media\\(pointer:coarse\\)\\]:w");

/**
 * A phone's root font is 13px, and a class spelled in px (`max-[480px]:gap-[15px]`) does not scale with it, so it
 * is that many px over 13 in rem. Ticket semantra/scene-ux/100 spaces a phone's buttons so each one's 40px
 * hit area (`PHONE_TAP_44`) stands clear of its neighbours' without drawing a button bigger.
 */
const phoneGapRem = (classes: string): number => {
  const match = /(?:^|\s)max-\[480px\]:gap-\[(\d+(?:\.\d+)?)px\](?:\s|$)/.exec(classes);
  if (!match) throw new Error(`no "max-[480px]:gap-[Npx]" in "${classes}"`);
  return Number(match[1]) / 13;
};

const box = {
  desktopButton: spacingRem(TOOLBAR_ICON_BUTTON_CLASS, "w"),
  mark: spacingRem(BRAND_MARK_CLASS, "w"),
  stripPad: 2 * spacingRem(STRIP_CLASS, "px"),
  stripGap: spacingRem(STRIP_CLASS, "gap"),
  barPad: 2 * spacingRem(TOOLBAR_BAR_CLASS, "p"),
  barGap: spacingRem(TOOLBAR_BAR_CLASS, "gap"),
  rowGap: spacingRem(TOP_ROW_CLASS, "gap"),
  phoneBarGap: phoneGapRem(TOOLBAR_BAR_CLASS),
};

/** Drawn minimums in rem that jsdom cannot measure (spec §2): a table, see the note above. */
const DRAWN = {
  name: 3, // the Workspace's name at its least (spec R9)
  workspaceButton: 2, // the Workspace menu button's padding (px-1.5) and its chevron, beyond the mark and the name
  groupSplitExtra: 1.25, // Group's chevron over a plain button
  viewChevron: 0.9,
  viewWord: 1.6,
  shareWord: 2.75,
  groupWord: 5.75,
  orderWord: 4.5, // "Order by", a field after it may shrink
};

/**
 * `phone` is a coarse pointer's 36px buttons at any width; `phone13` is a real phone (480px and under, a 13px root,
 * `PHONE_REM_RANGE`), whose buttons are those 36px (29.25px drawn) 10.5px apart so their 40px hit areas (a 39.75px pitch) stand clear
 * of each other (ticket semantra/scene-ux/100), with the one-button Group.
 */
type Target = "desktop" | "phone" | "phone13";
const button = (target: Target): number => (target === "desktop" ? box.desktopButton : PHONE_BUTTON_REM);

/** The phones' top row in rem: 320px to 480px wide, less the 1.5 rem of padding (19.5px) over the 13px root. */
const PHONE_REM_RANGE = { from: (320 - 19.5) / 13, to: (480 - 19.5) / 13 };
/** The targets a Scene of this top-row width can have: `phone13` only where a phone's width reaches. */
const targetsAt = (rem: number): Target[] =>
  rem >= PHONE_REM_RANGE.from && rem <= PHONE_REM_RANGE.to ? ["desktop", "phone", "phone13"] : ["desktop", "phone"];

/**
 * The non-shrinking parts of both bars at a fit, plus the gap between them (ticket quiet-scene/132: the
 * strip is the Workspace menu's button, the bar the palette's button, Group, Order by, View, Share and
 * the overflow, and Undo, which a phone keeps; every target is counted with it, since a viewport under
 * 640 px is a phone whatever its pointer).
 */
const topRowNeed = (fit: SceneFit, target: Target): number => {
  const b = button(target);
  // The Workspace menu's button is the strip's one part: the mark, the chevron, and the name from `name`.
  const strip = [box.mark + DRAWN.workspaceButton + (fit.name ? DRAWN.name : 0)];
  // One part per control the toolbar draws as its own flex child, so each takes its `gap-1`.
  const bar = [
    fit.paletteOnBar && b, // the command palette's button (ticket 073)
    // A phone takes the one-button Group (`GroupControl`): the split pair has no room for 40px hit areas.
    (fit.splitGroup && target !== "phone13" ? b + DRAWN.groupSplitExtra : b) + (fit.labels ? DRAWN.groupWord : 0), // Group
    fit.orderOnBar && b + (fit.labels ? DRAWN.orderWord : 0), // Order by, beside Group
    b + (fit.labels ? DRAWN.viewChevron + DRAWN.viewWord : 0), // View
    fit.shareOnBar && b + (fit.shareWord ? DRAWN.shareWord : 0), // Share
    fit.undoOnBar && b, // Undo (ticket 071), on a step of its own since ticket 073
    b, // the overflow, which always stands last
  ].filter(Boolean) as number[];
  const sum = (parts: number[]) => parts.reduce((a, c) => a + c, 0);
  const gaps = (parts: number[], gap: number) => gap * Math.max(0, parts.length - 1);
  return (
    box.stripPad + sum(strip) + gaps(strip, box.stripGap) +
    box.rowGap +
    box.barPad + sum(bar) + gaps(bar, target === "phone13" ? box.phoneBarGap : box.barGap)
  );
};

/** A 1 px border on both sides, in rem. */
const BORDERS = 2 / 16;

/**
 * The layout corner's pill, from its own classes: the wrapper's padding, gap and border, the pause
 * button (`StatusIconButton`'s `sm`), the 1 px divider with its `mx-0.5`, and the pill's 36 px items.
 */
const pill = {
  pad: 2 * spacingRem(SEGMENTED_PILL_WRAPPER, "p"),
  gap: spacingRem(SEGMENTED_PILL_WRAPPER, "gap"),
  pause: spacingRem(STATUS_ICON_BUTTON_SIZE_CLASSES.sm, "w"),
  divider: 1 / 16 + 2 * 0.125,
  item: spacingRem(SEGMENTED_PILL_ITEM, "w"),
  phoneGap: phoneGapRem(SEGMENTED_PILL_WRAPPER),
};

/**
 * The tiny corner (spec R14): pause, the divider, the empty preset group (still a flex child, so it
 * takes a gap) and More layouts.
 */
const cornerTiny = BORDERS + pill.pad + pill.pause + pill.divider + pill.item + 3 * pill.gap;

/** A phone's corner: the pill's three gaps are its `max-[480px]:gap-[10.5px]`, for the same reason as the toolbar's. */
const phoneCornerExtra = 3 * (pill.phoneGap - pill.gap);

/**
 * The bottom row (spec R1, R12, R14): the left column (the Filters card, or its icon) and the layout
 * corner, with one gap; the query bar's middle column went with the bar (ticket 073). The icon, the
 * tiny corner and the menu button are read from classes; the rest is a table of drawn widths in rem
 * (the card is `w-[min(280px,100%)]`; the compact corner is spec §5's).
 */
const BOTTOM = {
  gap: spacingRem(BOTTOM_ROW_CLASS, "gap"),
  icon: { desktop: spacingRem(FOLDED_ICON_CLASS.desktop, "min-w"), phone: spacingRem(FOLDED_ICON_CLASS.phone, "min-w") },
  cornerCompact: 10, // pause, the active preset, More layouts
  cornerTiny,
  menuButton: pill.item, // More layouts
};

/** The corner at a fit: pause, the active layout and More layouts (the Cohesion slider is in the menu), or pause and More layouts only. */
const cornerWidth = (fit: SceneFit, target: Target = "desktop"): number =>
  (fit.cornerPreset ? BOTTOM.cornerCompact : BOTTOM.cornerTiny) +
  (target === "phone13" ? phoneCornerExtra : 0);

describe("the top row fits at every step (spec R1, CR13)", () => {
  const steps = [...new Set(Object.values(FIT_FROM_REM))].sort((a, b) => a - b);
  for (const from of steps) {
    for (const target of targetsAt(from)) {
      it(`at ${from} rem with ${target} targets`, () => {
        expect(topRowNeed(fitForWidth(from), target)).toBeLessThanOrEqual(from);
      });
    }
  }

  // Ticket 073 fix round 1: a phone's root is 13 px (`index.css`, 480 px and under), so its top row is
  // (Scene px - 1.5 rem of padding) / 13: 27.35 rem on a 375 px phone, 28.5 on a 390 px one. Both hold
  // the palette's button and Undo (a phone has no Cmd-Z); Share is a ⋯ row there (it has the step 33).
  it("holds the palette's button and Undo on a 375 px and a 390 px phone", () => {
    for (const rem of [(375 - 19.5) / 13, (390 - 19.5) / 13]) {
      const fit = fitForWidth(rem);
      expect(fit, `at ${rem} rem`).toMatchObject({ paletteOnBar: true, undoOnBar: true, shareOnBar: false });
      expect(topRowNeed(fit, "phone13"), `at ${rem} rem`).toBeLessThanOrEqual(rem);
    }
  });

  // Ticket semantra/scene-ux/100: a phone's top-bar buttons are 29.25 px drawn with a 40 px hit area each, so
  // the pitch from one centre to the next is what the hit areas need (a quarter px of overlap at most).
  it("spaces a phone's buttons so their 40px hit areas stand clear", () => {
    expect((PHONE_BUTTON_REM + box.phoneBarGap) * 13).toBeGreaterThanOrEqual(39.75);
    expect((PHONE_BUTTON_REM + pill.phoneGap) * 13).toBeGreaterThanOrEqual(39.75);
  });

  // A 1024 px docked Scene (about 37.4 rem): the palette's button, Order by, Share and the name are on the bar.
  it("holds a 1024 px docked Scene's top row with the palette's button, Order by, Share and the name", () => {
    const fit = fitForWidth(37.4);
    expect(fit).toMatchObject({ paletteOnBar: true, undoOnBar: true, orderOnBar: true, shareOnBar: true, name: true });
    for (const target of ["desktop", "phone"] as const) expect(topRowNeed(fit, target)).toBeLessThanOrEqual(37.4);
  });

  // Ticket quiet-scene/132: at the widest, with every word, the bar still fits a Scene at `labels`.
  it("holds the whole bar with its words at the step that gives them", () => {
    const fit = fitForWidth(FIT_FROM_REM.labels);
    expect(fit).toMatchObject({ labels: true, shareWord: true, orderOnBar: true, shareOnBar: true });
    for (const target of ["desktop", "phone"] as const) expect(topRowNeed(fit, target)).toBeLessThanOrEqual(FIT_FROM_REM.labels);
  });

  it("reads its box from the chrome's own classes", () => {
    expect(BOTTOM.icon).toEqual({ desktop: 42 / 16, phone: 3 });
    expect(pill).toEqual({ pad: 0.5, gap: 0.25, pause: 2, divider: 0.3125, item: 2.25, phoneGap: 10.5 / 13 });
    expect(BOTTOM.cornerTiny).toBeCloseTo(5.9375);
    expect(BOTTOM.menuButton).toBe(2.25);
    expect(PHONE_BUTTON_REM).toBe(2.25);
    expect(box).toEqual({
      desktopButton: 2,
      mark: 1.25,
      stripPad: 1,
      stripGap: 0.5,
      barPad: 0.5,
      barGap: 0.25,
      rowGap: 0.75,
      phoneBarGap: 15 / 13,
    });
  });
});

describe("the bottom row fits at every step (spec R1, R12, R14)", () => {
  const steps = [...new Set(Object.values(FIT_FROM_REM))].sort((a, b) => a - b);

  it("holds the folded Filters icon and the corner at every step", () => {
    for (const from of steps) {
      const fit = fitForWidth(from);
      for (const target of targetsAt(from)) {
        const need = BOTTOM.icon[target === "desktop" ? "desktop" : "phone"] + cornerWidth(fit, target) + BOTTOM.gap;
        expect(need, `at ${from} rem with ${target} targets`).toBeLessThanOrEqual(from);
      }
    }
  });
});
