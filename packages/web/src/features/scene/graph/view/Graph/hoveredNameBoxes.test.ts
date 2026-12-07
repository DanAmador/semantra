import { Matrix4, PerspectiveCamera } from "three";
import { afterEach, describe, expect, it } from "vitest";

import { hoveredNameBoxes, projectScreenBox, setHoveredNameBox } from "./hoveredNameBoxes";

describe("hoveredNameBoxes: where a hovered node's name sits on screen (#224)", () => {
  afterEach(() => {
    setHoveredNameBox("a", null);
    setHoveredNameBox("b", null);
  });

  it("projects a label-local box to canvas pixels, y down", () => {
    const camera = new PerspectiveCamera(50, 800 / 600, 0.1, 10000);
    camera.position.set(0, 0, 500);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const size = { width: 800, height: 600 };

    const centred = projectScreenBox(new Matrix4(), camera, size, { x0: -40, x1: 40, y0: -10, y1: 10 })!;
    expect((centred.x0 + centred.x1) / 2).toBeCloseTo(400, 3);
    expect((centred.y0 + centred.y1) / 2).toBeCloseTo(300, 3);
    expect(centred.x1 - centred.x0).toBeGreaterThan(centred.y1 - centred.y0);

    // A box above the label's origin in the world is above it on screen.
    const above = projectScreenBox(new Matrix4().makeTranslation(0, 50, 0), camera, size, {
      x0: -40,
      x1: 40,
      y0: -10,
      y1: 10,
    })!;
    expect(above.y1).toBeLessThan(centred.y1);
  });

  it("has no box for a name behind the camera", () => {
    const camera = new PerspectiveCamera(50, 1, 0.1, 10000);
    camera.position.set(0, 0, 500);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const behind = new Matrix4().makeTranslation(0, 0, 900);
    expect(projectScreenBox(behind, camera, { width: 100, height: 100 }, { x0: -1, x1: 1, y0: -1, y1: 1 })).toBeNull();
  });

  it("keeps one box per hovered node, says when one changed, and drops it when the hover ends", () => {
    expect(setHoveredNameBox("a", { x0: 0, x1: 10, y0: 0, y1: 10 })).toBe(true);
    // Sub-pixel creep is no change: the territory layer is not woken for it.
    expect(setHoveredNameBox("a", { x0: 0.2, x1: 10.2, y0: 0, y1: 10 })).toBe(false);
    expect(setHoveredNameBox("a", { x0: 5, x1: 15, y0: 0, y1: 10 })).toBe(true);
    setHoveredNameBox("b", { x0: 50, x1: 60, y0: 0, y1: 10 });
    expect([...hoveredNameBoxes().keys()]).toEqual(["a", "b"]);
    expect(setHoveredNameBox("a", null)).toBe(true);
    expect(setHoveredNameBox("a", null)).toBe(false);
    expect([...hoveredNameBoxes().keys()]).toEqual(["b"]);
  });
});
