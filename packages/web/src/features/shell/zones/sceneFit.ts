import { createContext, useContext, useLayoutEffect, useState, type RefObject } from "react";

/**
 * What the Scene's chrome can show at the Scene's own size (spec §2, R1 and R2). In the docked
 * layout the Scene shares the window with Panels, so the viewport says nothing about the room the
 * chrome has: at 1024 px with Panels docked the Scene is about 584 px, in the Thin Layout about 220,
 * and a Panel docked under it takes its height. The View menu is the only way to switch Layouts and
 * open Panels, so it never leaves.
 *
 * The corner rule (R1): every chrome bar keeps its corner at every width and shrinks sideways. The top
 * row never wraps and the bottom row is always one row of two columns; nothing moves into another
 * zone's place. The toolbar is the controls used every minute (ticket quiet-scene/132): the palette's
 * button, Group, Order by, View and Share, and a ⋯ for the rest; the strip is the Workspace menu's one
 * button. As the Scene narrows, the order things go (each at its `FIT_FROM_REM` width):
 *   1. words become icons: the labels (80), Share's word (48.5);
 *   2. what does not fit goes into the toolbar's overflow: Share (33), Order by (27.5), Undo on a phone
 *      (25), the command palette's button (20), then Group's split form (18);
 *   3. the strip's Workspace name shrinks to the mark (36.5), the step title to nothing first (37);
 *   4. below the top bar, the selection chip moves to the band (48), the gesture hint goes (48), and the
 *      layout corner, which is pause, the active layout and a More layouts menu (with the Cohesion slider)
 *      at every width (ticket quiet-scene/140), keeps only pause and More layouts (20).
 * Each step is checked against the drawn widths of both bars by `chromeBudget.test.ts` (CR13). The
 * width is in rem of the root font, which is 13 px on a phone (`index.css`, 480 px and under): a 375 px
 * phone's top row is 27.35 rem, a 390 px one 28.5, and a 1024 px window with Panels docked about 37.4.
 */
export interface SceneFit {
  /** Group as a toggle plus a chevron; below this one button that opens the Group menu. */
  splitGroup: boolean;
  /**
   * Undo on the toolbar, a phone's only (it has no Cmd-Z): below this a row in the overflow, which
   * holds it on every other Scene.
   */
  undoOnBar: boolean;
  /** Order by on the toolbar, beside Group; below this an "Order by" row in the overflow. */
  orderOnBar: boolean;
  /** Share on the toolbar; below this a row in the overflow. */
  shareOnBar: boolean;
  /** The Workspace's name on the strip beside the mark (at least 3 rem); below this the mark alone is the Workspace menu's button. */
  name: boolean;
  /** The current step's title on the strip. */
  stepTitle: boolean;
  /** Share's word. */
  shareWord: boolean;
  /** The words on Group, Order by and View, and the gesture hint's full line. */
  labels: boolean;
  /** The selection chip in one row (a Scene of about 420 px); below this the name has a row of its own over the buttons. */
  chipRow: boolean;
  /** The same for a note's chip, which has Open and Similar too. */
  noteChipRow: boolean;
  /** The selection chip in the top right beside the Scene; below this it sits in the band at the bottom. */
  chipInDock: boolean;
  /** The gesture hint, bottom left: wide enough, and not a short Scene. */
  hint: boolean;
  /** The compact corner keeps the active preset's button; below this pause and More layouts only. */
  cornerPreset: boolean;
  /** The Scene is short: what grows up from the bottom row keeps to a share of its height (`--scene-h`). */
  short: boolean;
}

/** Everything shown: before the Scene is measured, and tests with no measuring. */
export const FULL_FIT: SceneFit = {
  splitGroup: true,
  undoOnBar: true,
  orderOnBar: true,
  shareOnBar: true,
  name: true,
  stepTitle: true,
  shareWord: true,
  labels: true,
  chipRow: true,
  noteChipRow: true,
  chipInDock: true,
  hint: true,
  cornerPreset: true,
  short: false,
};

/**
 * The top row's width, in rem, from which each part shows (spec §2's table, in its order). Ticket
 * quiet-scene/132 cut the bar to the palette's button, Group, Order by, View and Share (the rest is in
 * View, the Workspace menu or the ⋯) and the strip to the Workspace menu's button, so the steps of the
 * parts that left (the strip's Datasets, Scene Queries and Timeline buttons, Blueprint, Save, Capture,
 * Labels and 2D/3D, the shortcuts and account) are gone, and `labels` came down from 92.5 to 80, so the
 * words show in a 1440 px window's Scene alone (about 88 rem; `chromeBudget.test.ts` checks each step). Order by,
 * Undo and Group's split form keep the steps they had on the phone; Fit and Redo are
 * overflow rows at every width.
 */
export const FIT_FROM_REM = {
  splitGroup: 18,
  undoOnBar: 25,
  orderOnBar: 27.5,
  shareOnBar: 33,
  name: 36.5,
  stepTitle: 37,
  shareWord: 48.5,
  labels: 80,
  chipRow: 24.75,
  noteChipRow: 33,
  chipInDock: 48,
  hint: 48,
  cornerPreset: 20,
} as const satisfies Record<Exclude<keyof SceneFit, "short">, number>;

/** The Scene's height, in rem, under which it is short (scene-ux R8). */
export const SHORT_BELOW_REM = 32;

/** The CSS variable, in px, on the zones root: the Scene's measured height, for the chrome's height caps. */
export const SCENE_HEIGHT_VAR = "--scene-h";

/** `widthRem` is the top bar's width in rem (its container, not the window); `heightRem` the Scene's height. */
export const fitForSize = (widthRem: number, heightRem: number): SceneFit => {
  const from = (part: keyof typeof FIT_FROM_REM): boolean => widthRem >= FIT_FROM_REM[part];
  const short = heightRem < SHORT_BELOW_REM;
  return {
    ...(Object.fromEntries(
      (Object.keys(FIT_FROM_REM) as (keyof typeof FIT_FROM_REM)[]).map((part) => [part, from(part)]),
    ) as Record<keyof typeof FIT_FROM_REM, boolean>),
    hint: from("hint") && !short,
    short,
  };
};

/** The fit by width alone: a Scene of unlimited height. */
export const fitForWidth = (widthRem: number): SceneFit => fitForSize(widthRem, Number.POSITIVE_INFINITY);

const sameFit = (a: SceneFit, b: SceneFit): boolean =>
  (Object.keys(a) as (keyof SceneFit)[]).every((key) => a[key] === b[key]);

const SceneFitContext = createContext<SceneFit>(FULL_FIT);
export const SceneFitProvider = SceneFitContext.Provider;

/** What the chrome can show at this Scene's size. Outside the Scene's chrome zones, everything. */
export const useSceneFit = (): SceneFit => useContext(SceneFitContext);

const rootFontPx = (): number => {
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(size) && size > 0 ? size : 16;
};

/**
 * Measures `ref`'s width (the top bar row, which is the Scene's width less its padding) and, given a
 * `heightRef` (the zones root, whose box is the Scene's), the Scene's height, and keeps what fits at
 * both. Writes the height as `--scene-h` on `heightRef`'s element, so the chrome caps heights in CSS
 * (scene-ux R1). A height of 0 (a hidden pane not yet laid out) is no limit. Measures before paint, so
 * the first frame is already the right one. Without a ResizeObserver (jsdom) nothing is measured and
 * everything is shown.
 */
export const useMeasuredSceneFit = (
  ref: RefObject<HTMLElement | null>,
  enabled: boolean,
  heightRef?: RefObject<HTMLElement | null>,
): SceneFit => {
  const [fit, setFit] = useState<SceneFit>(FULL_FIT);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!enabled || !element || typeof ResizeObserver === "undefined") {
      setFit((current) => (sameFit(current, FULL_FIT) ? current : FULL_FIT));
      return;
    }
    const box = heightRef?.current ?? null;
    const measure = () => {
      const font = rootFontPx();
      const drawn = box ? box.getBoundingClientRect().height : 0;
      if (box) {
        if (drawn > 0) box.style.setProperty(SCENE_HEIGHT_VAR, `${Math.round(drawn)}px`);
        else box.style.removeProperty(SCENE_HEIGHT_VAR);
      }
      const height = drawn > 0 ? drawn / font : Number.POSITIVE_INFINITY;
      const next = fitForSize(element.getBoundingClientRect().width / font, height);
      setFit((current) => (sameFit(current, next) ? current : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (box) observer.observe(box);
    return () => observer.disconnect();
  }, [ref, enabled, fit, heightRef]);
  return fit;
};
