import { describe, expect, it } from "vitest";

import { BLUEPRINT_MIN_SIZE, blueprintControlsTop, blueprintCornerArea, emptiestCorner } from "./blueprintPlacement";

import type { SceneObstructions } from "@/features/shell/obstructions/sceneObstructions";

const size = { width: 1440, height: 900 };
const chrome: SceneObstructions = {
  width: 1440,
  height: 900,
  top: 60,
  bottom: 820,
  rightDock: null,
  cards: [],
};

/** `count` node positions packed around a point on screen. */
const cluster = (x: number, y: number, count = 50) =>
  new Map(Array.from({ length: count }, (_, i) => [`n${x}-${y}-${i}`, { x: x + (i % 7), y: y + (i % 5) }] as const));

describe("emptiestCorner", () => {
  it("picks the quadrant of the free area that holds the fewest of the graph's nodes", () => {
    // The graph fills the left half and the bottom right: the top right is empty.
    const positions = new Map([...cluster(300, 300), ...cluster(300, 700), ...cluster(1100, 700)]);
    expect(emptiestCorner({ size, chrome, positions })).toBe("top-right");
  });

  it("counts the chrome's cards over a quadrant as taken", () => {
    // No nodes anywhere, but a tall card covers the top right.
    const covered = { ...chrome, cards: [{ x: 900, y: 60, width: 540, height: 380 }] };
    expect(emptiestCorner({ size, chrome: covered, positions: new Map() })).not.toBe("top-right");
  });

  it("prefers the top right when every quadrant is as empty", () => {
    expect(emptiestCorner({ size, chrome, positions: undefined })).toBe("top-right");
  });
});

describe("blueprintCornerArea", () => {
  it("fills that quadrant of the area the chrome leaves free, inside a margin", () => {
    const area = blueprintCornerArea({ size, chrome, corner: "bottom-left" });
    expect(area.x).toBeGreaterThanOrEqual(0);
    expect(area.y).toBeGreaterThanOrEqual(chrome.top + (chrome.bottom - chrome.top) / 2 - 1);
    expect(area.x + area.width).toBeLessThanOrEqual(size.width / 2 + 1);
    expect(area.y + area.height).toBeLessThanOrEqual(chrome.bottom);
    expect(area.width).toBeGreaterThanOrEqual(BLUEPRINT_MIN_SIZE.width);
  });

  it("stays clear of a docked panel", () => {
    const docked = { ...chrome, rightDock: { x: 1080, y: 60, width: 360, height: 760 } };
    const area = blueprintCornerArea({ size, chrome: docked, corner: "top-right" });
    expect(area.x + area.width).toBeLessThanOrEqual(1080);
  });

  it("grows from its corner, only as far as it must, when a quarter is too short to read", () => {
    // A free area 330 px high: a quarter is 165 px, too short for the map.
    const short = { ...chrome, top: 150, bottom: 480 };
    const area = blueprintCornerArea({ size, chrome: short, corner: "top-right" });
    // Still in the right half and against the top, now tall enough, and no taller than the free area.
    expect(area.x).toBeGreaterThanOrEqual(size.width / 2);
    expect(area.y).toBeLessThanOrEqual(150 + 8);
    expect(area.height).toBeGreaterThanOrEqual(BLUEPRINT_MIN_SIZE.height);
    expect(area.y + area.height).toBeLessThanOrEqual(480);
  });

  it("grows past the quarter on a small screen, never past the free area", () => {
    const small = { width: 700, height: 520 };
    const tight = { ...chrome, width: 700, height: 520, top: 60, bottom: 460 };
    const area = blueprintCornerArea({ size: small, chrome: tight, corner: "top-right" });
    expect(area.width).toBeGreaterThan(small.width / 2);
  });

  it("takes a quarter of the whole canvas while no chrome is measured yet", () => {
    const area = blueprintCornerArea({ size, chrome: null, corner: "top-left" });
    expect(area.width).toBeLessThanOrEqual(size.width / 2);
    expect(area.height).toBeLessThanOrEqual(size.height / 2);
  });
});

describe("blueprintControlsTop: the title row clears the chrome over it", () => {
  const rows = { width: 960, height: 640, top: 150, bottom: 560, rightDock: null };
  const workspace = { x: 12, y: 12, width: 208, height: 42 };

  it("is the top of the Scene with nothing there, and the top row's end when only that is known", () => {
    expect(blueprintControlsTop(null, 40)).toBe(0);
    expect(blueprintControlsTop({ ...rows, cards: [] }, 40)).toBe(0);
    expect(blueprintControlsTop(rows, 40)).toBe(150);
  });

  it("goes under the Workspace card, and is not pushed by the view cube in the far corner", () => {
    const cube = { x: 860, y: 70, width: 80, height: 80 };
    expect(blueprintControlsTop({ ...rows, cards: [cube, workspace] }, 40)).toBe(54);
  });

  it("goes under a second card right below the first, and ignores one with room above it", () => {
    const second = { x: 12, y: 60, width: 208, height: 40 };
    const low = { x: 12, y: 500, width: 40, height: 40 };
    expect(blueprintControlsTop({ ...rows, cards: [workspace, second, low] }, 40)).toBe(100);
  });

  it("stays above the bottom chrome when cards fill the left side", () => {
    expect(blueprintControlsTop({ ...rows, cards: [{ x: 0, y: 0, width: 400, height: 640 }] }, 40)).toBe(150);
  });
});
