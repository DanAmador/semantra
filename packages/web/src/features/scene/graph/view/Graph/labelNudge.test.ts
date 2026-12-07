import { describe, expect, it } from "vitest";

import { MIN_NUDGE_PX, NUDGE_MARGIN_PX, nudgeLabelBox, type Nudge } from "./labelNudge";

const W = 800;
const H = 600;
const box = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
const nudge = (b: ReturnType<typeof box>, obstacles: ReturnType<typeof box>[] = []): Nudge =>
  nudgeLabelBox(b, W, H, obstacles, { dx: 0, dy: 0, way: 0 });
const moved = (b: ReturnType<typeof box>, n: Nudge) => box(b.x0 + n.dx, b.y0 + n.dy, b.x1 + n.dx, b.y1 + n.dy);

describe("nudgeLabelBox: the canvas's edge", () => {
  it("leaves a label inside the canvas where it is", () => {
    expect(nudge(box(300, 200, 400, 230))).toMatchObject({ dx: 0, dy: 0 });
  });

  it("slides a label cut off at each edge back inside, with the margin", () => {
    expect(moved(box(-40, 200, 60, 230), nudge(box(-40, 200, 60, 230))).x0).toBe(NUDGE_MARGIN_PX);
    expect(moved(box(740, 200, 840, 230), nudge(box(740, 200, 840, 230))).x1).toBe(W - NUDGE_MARGIN_PX);
    expect(moved(box(300, -20, 400, 10), nudge(box(300, -20, 400, 10))).y0).toBe(NUDGE_MARGIN_PX);
    expect(moved(box(300, 580, 400, 610), nudge(box(300, 580, 400, 610))).y1).toBe(H - NUDGE_MARGIN_PX);
  });

  it("slides a label cut off at a corner on both axes", () => {
    const b = box(-30, 590, 70, 620);
    const m = moved(b, nudge(b));
    expect(m.x0).toBe(NUDGE_MARGIN_PX);
    expect(m.y1).toBe(H - NUDGE_MARGIN_PX);
  });

  it("drops a shift under the threshold, so a still camera does not jitter", () => {
    expect(nudge(box(NUDGE_MARGIN_PX - (MIN_NUDGE_PX - 1), 200, 100, 230))).toMatchObject({ dx: 0, dy: 0 });
  });

  it("aligns a label wider than the canvas to the left edge", () => {
    const b = box(-100, 200, 1000, 230);
    expect(moved(b, nudge(b)).x0).toBe(NUDGE_MARGIN_PX);
  });

  it("gives the same shift for the same inputs", () => {
    const b = box(-40, 200, 60, 230);
    expect(nudge(b)).toEqual(nudge(b));
  });
});

describe("nudgeLabelBox: Group names", () => {
  const name = box(300, 280, 500, 300);

  it("slides a label sitting on a Group name clear of it by the shortest way", () => {
    const b = box(350, 270, 450, 295); // centre above the name's: up is shorter
    const m = moved(b, nudge(b, [name]));
    expect(m.y1).toBeLessThanOrEqual(name.y0 - NUDGE_MARGIN_PX);
    expect(m.x0).toBe(b.x0);
  });

  it("slides it down when the name is above its centre", () => {
    const b = box(350, 290, 450, 315);
    const m = moved(b, nudge(b, [name]));
    expect(m.y0).toBeGreaterThanOrEqual(name.y1 + NUDGE_MARGIN_PX);
  });

  it("leaves a label clear of every name where it is", () => {
    expect(nudge(box(350, 200, 450, 225), [name])).toMatchObject({ dx: 0, dy: 0 });
  });

  it("keeps the label on the canvas when stepping off a name would leave it", () => {
    const top = box(0, 0, 800, 20);
    const b = box(350, 5, 450, 30);
    const m = moved(b, nudge(b, [top]));
    expect(m.y0).toBeGreaterThanOrEqual(top.y1 + NUDGE_MARGIN_PX);
    expect(m.y1).toBeLessThanOrEqual(H - NUDGE_MARGIN_PX);
  });

  it("clears two names the label sits across", () => {
    const upper = box(300, 250, 500, 266);
    const lower = box(300, 284, 500, 300);
    const b = box(350, 262, 450, 288);
    const m = moved(b, nudge(b, [upper, lower]));
    const clear = (o: ReturnType<typeof box>) => m.y1 <= o.y0 || m.y0 >= o.y1 || m.x1 <= o.x0 || m.x0 >= o.x1;
    expect(clear(upper)).toBe(true);
    expect(clear(lower)).toBe(true);
  });

  it("stays on the side it went last frame while that side is about as short: no hop at the name's midline", () => {
    const b = box(350, 278, 450, 303); // a hair below the name's midline: down is 1 px shorter
    const fresh = nudgeLabelBox(b, W, H, [name], { dx: 0, dy: 0, way: 0 });
    expect(fresh.dy).toBeGreaterThan(0);
    expect(fresh.way).toBe(1);

    const wentUp = nudgeLabelBox(b, W, H, [name], { dx: 0, dy: 0, way: 0 }, -1);
    expect(moved(b, wentUp).y1).toBeLessThanOrEqual(name.y0 - NUDGE_MARGIN_PX);
    expect(wentUp.way).toBe(-1);
  });

  it("leaves the last side once the other is much shorter", () => {
    const b = box(350, 293, 450, 318); // well below the midline
    const n = nudgeLabelBox(b, W, H, [name], { dx: 0, dy: 0, way: 0 }, -1);
    expect(moved(b, n).y0).toBeGreaterThanOrEqual(name.y1 + NUDGE_MARGIN_PX);
    expect(n.way).toBe(1);
  });
});
