import { describe, expect, it } from "vitest";

import {
  largestFreeRect,
  obstructionsFromRects,
  unobstructedRect,
  useSceneObstructionsStore,
  type SceneRect,
} from "./sceneObstructions";

const scene = { width: 1280, height: 800 };

describe("scene obstructions (#86, for camera framing)", () => {
  it("measures the chrome that covers the canvas", () => {
    const o = obstructionsFromRects({
      scene,
      topRow: { x: 16, y: 16, width: 1248, height: 144 },
      timeline: { x: 16, y: 583, width: 1248, height: 110 },
      bottomRow: { x: 16, y: 701, width: 1248, height: 83 },
      rightDock: [{ x: 896, y: 168, width: 368, height: 407 }],
    });
    expect(o).toMatchObject({ width: 1280, height: 800, top: 160, bottom: 583 });
    expect(o.rightDock).toEqual({ x: 896, y: 168, width: 368, height: 407 });
    expect(unobstructedRect(o)).toEqual({ x: 0, y: 160, width: 896, height: 423 });
  });

  it("uses the bottom row when there is no timeline band, and ignores empty docks", () => {
    const o = obstructionsFromRects({
      scene,
      topRow: { x: 16, y: 16, width: 1248, height: 100 },
      timeline: { x: 16, y: 700, width: 1248, height: 0 },
      bottomRow: { x: 16, y: 720, width: 1248, height: 64 },
      rightDock: [],
    });
    expect(o.bottom).toBe(720);
    expect(o.rightDock).toBeNull();
    expect(unobstructedRect(o)).toEqual({ x: 0, y: 116, width: 1280, height: 604 });
  });

  it("only notifies when the geometry actually changes", () => {
    const o = obstructionsFromRects({ scene, topRow: null, timeline: null, bottomRow: null, rightDock: [] });
    useSceneObstructionsStore.getState().setObstructions(o);
    const first = useSceneObstructionsStore.getState().obstructions;
    useSceneObstructionsStore.getState().setObstructions({ ...o });
    expect(useSceneObstructionsStore.getState().obstructions).toBe(first);
  });
});

/** The chrome of a 1280 by 800 Scene with one Dataset open grouped, as measured live (#206). */
const brandCard: SceneRect = { x: 16, y: 16, width: 243, height: 157 };
const toolbar: SceneRect = { x: 555, y: 16, width: 709, height: 44 };
const viewCube: SceneRect = { x: 1172, y: 68, width: 92, height: 92 };
const timelineBand: SceneRect = { x: 16, y: 632, width: 1248, height: 40 };
const filters: SceneRect = { x: 16, y: 680, width: 208, height: 41 };
const hint: SceneRect = { x: 16, y: 729, width: 208, height: 55 };
const consoleCard: SceneRect = { x: 236, y: 680, width: 765, height: 104 };
const layoutCorner: SceneRect = { x: 1013, y: 738, width: 251, height: 46 };
const chromeCards = [brandCard, toolbar, viewCube, timelineBand, filters, hint, consoleCard, layoutCorner];

describe("largestFreeRect (#206: a card in a corner is not a band across the canvas)", () => {
  it("is the whole canvas with no cards", () => {
    expect(largestFreeRect(scene, [])).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
  });

  it("runs between the brand card and the view cube, from under the toolbar to the timeline band", () => {
    // By rows the free band is 181..632 (451 px): the brand card's height
    // counted across the whole canvas. Card by card it is 572 px high.
    expect(largestFreeRect(scene, chromeCards)).toEqual({ x: 259, y: 60, width: 913, height: 572 });
  });

  it("takes the side of a card that leaves the longer short side", () => {
    const dock: SceneRect = { x: 896, y: 168, width: 368, height: 420 };
    expect(largestFreeRect(scene, [...chromeCards, dock])).toEqual({ x: 259, y: 60, width: 637, height: 572 });
  });

  it("takes the larger part when a card cuts the canvas in two", () => {
    expect(largestFreeRect(scene, [{ x: 0, y: 500, width: 1280, height: 60 }])).toEqual({
      x: 0,
      y: 0,
      width: 1280,
      height: 500,
    });
  });

  it("ignores what lies outside the canvas, and clips a card that runs past its edge", () => {
    expect(
      largestFreeRect(scene, [
        { x: -200, y: 0, width: 100, height: 800 },
        { x: 1200, y: -50, width: 300, height: 900 },
      ]),
    ).toEqual({ x: 0, y: 0, width: 1200, height: 800 });
  });

  it("is an empty box when the cards cover everything", () => {
    const free = largestFreeRect(scene, [{ x: 0, y: 0, width: 1280, height: 800 }]);
    expect(free.width * free.height).toBe(0);
  });
});

describe("scene obstructions, card by card (#206)", () => {
  const rows = { scene, topRow: null, timeline: null, bottomRow: null, rightDock: [] };

  it("keeps the cards it is given, without the ones that show nothing", () => {
    const o = obstructionsFromRects({ ...rows, cards: [brandCard, { x: 16, y: 181, width: 0, height: 0 }, toolbar] });
    expect(o.cards).toEqual([brandCard, toolbar]);
  });

  it("keeps `top` and `bottom` at the rows' edges, whatever the cards in them measure", () => {
    // The drawer, its pane and the Blueprint's dock place themselves from these two
    // (`DatasetsDrawer`, `LensDock`): below the whole top row, above the timeline band. The cards
    // are for camera framing only and must not move them.
    const measuredRows = {
      ...rows,
      topRow: { x: 16, y: 16, width: 1248, height: 165 },
      timeline: { x: 16, y: 608, width: 1248, height: 64 },
      bottomRow: { x: 16, y: 680, width: 1248, height: 104 },
    };
    const byRows = obstructionsFromRects(measuredRows);
    // A toolbar 44 px high and a brand card 157 px high in a top row 165 px high; a chip in the timeline band.
    const withCards = obstructionsFromRects({
      ...measuredRows,
      cards: [toolbar, brandCard, { x: 575, y: 632, width: 130, height: 40 }],
    });

    expect(withCards.top).toBe(181);
    expect(withCards.bottom).toBe(608);
    expect({ ...withCards, cards: undefined }).toEqual({ ...byRows, cards: undefined });
    // No card reaches the top row's edge, and the free box for framing starts well above it.
    expect(largestFreeRect(scene, withCards.cards ?? []).y).toBeLessThan(withCards.top);
  });

  it("leaves the rows' box for what reads it (`unobstructedRect`) as it was, with cards measured", () => {
    const o = obstructionsFromRects({
      ...rows,
      topRow: { x: 16, y: 16, width: 1248, height: 165 },
      timeline: { x: 16, y: 608, width: 1248, height: 64 },
      cards: chromeCards,
    });
    expect(unobstructedRect(o)).toEqual({ x: 0, y: 181, width: 1280, height: 427 });
  });

  it("has no cards when only the rows were measured", () => {
    expect(obstructionsFromRects(rows).cards).toBeUndefined();
  });

  it("notifies when a card changes and nothing else does", () => {
    const store = useSceneObstructionsStore.getState();
    store.setObstructions(obstructionsFromRects({ ...rows, cards: [brandCard] }));
    const first = useSceneObstructionsStore.getState().obstructions;

    store.setObstructions(obstructionsFromRects({ ...rows, cards: [{ ...brandCard }] }));
    expect(useSceneObstructionsStore.getState().obstructions).toBe(first);

    store.setObstructions(obstructionsFromRects({ ...rows, cards: [{ ...brandCard, height: 200 }] }));
    expect(useSceneObstructionsStore.getState().obstructions).not.toBe(first);
    store.setObstructions(null);
  });
});
