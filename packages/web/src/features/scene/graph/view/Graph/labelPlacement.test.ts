import { describe, expect, it } from "vitest";

import type { Rect } from "./labelBudget";
import { dotBoxAt, easeLabelPlacement, placeLabels, type LabelPlacement, type LabelPlacementInput } from "./labelPlacement";

const W = 800;
const H = 600;
const box = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0, y0, x1, y1 });
const label = (id: string, b: Rect, more: Partial<LabelPlacementInput> = {}): LabelPlacementInput => ({
  id,
  box: b,
  pinned: true,
  stayPut: false,
  first: false,
  ...more,
});
const place = (items: LabelPlacementInput[], obstacles: Rect[] = []) => {
  const out = new Map<string, LabelPlacement>();
  placeLabels(items, W, H, obstacles, new Map(), out);
  return out;
};
const moved = (b: Rect, p: LabelPlacement | undefined): Rect =>
  box(b.x0 + (p?.dx ?? 0), b.y0 + (p?.dy ?? 0), b.x1 + (p?.dx ?? 0), b.y1 + (p?.dy ?? 0));
const apart = (a: Rect, b: Rect): boolean => a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0;

describe("placeLabels: numbered names stay beside their dots", () => {
  const dotAt = (x: number, y: number) => dotBoxAt({ x: (x / W) * 2 - 1, y: 1 - (y / H) * 2 }, { width: W, height: H });

  it("covers no numbered dot and no other numbered name", () => {
    // Two dots close together, a name of three lines on the first.
    const names = [
      label("a", box(240, 270, 360, 320), { dot: dotAt(300, 305) }),
      label("b", box(280, 290, 400, 310), { dot: dotAt(340, 311) }),
    ];
    const boxes = new Map(names.map((n) => [n.id, n.box]));
    const dots = names.map((n) => n.dot!);
    const out = place(names);
    const [a, b] = ["a", "b"].map((id) => moved(boxes.get(id)!, out.get(id)));
    expect(apart(a, b)).toBe(true);
    for (const dot of dots) expect(apart(a, dot) && apart(b, dot)).toBe(true);
    // Each touches its own dot, so neither reads as the other's.
    for (const [name, dot] of [[a, dots[0]], [b, dots[1]]]) {
      expect(name.x0 < dot.x1 && name.x1 > dot.x0).toBe(true);
      expect(Math.min(Math.abs(dot.y0 - name.y1), Math.abs(name.y0 - dot.y1))).toBeLessThan(4);
    }
  });

  it("keeps the spot it has while that is free", () => {
    const item = label("a", box(240, 270, 360, 290), { dot: dotAt(300, 302) });
    const out = new Map<string, LabelPlacement>();
    placeLabels([item], W, H, [], new Map([["a", 6]]), out);
    expect(out.get("a")!.way).toBe(6);
    expect(moved(item.box, out.get("a")).y0).toBeGreaterThan(item.dot!.y1);
  });

  it("is not pushed away by a Group name, as other pinned names are", () => {
    const name = box(200, 260, 500, 300);
    const at = box(240, 270, 360, 290);
    const dot = dotAt(300, 302);
    expect(place([label("a", at, { dot })], [name]).get("a")).toEqual(place([label("a", at, { dot })]).get("a"));
    expect(place([label("a", at)], [name]).get("a")!.dy).not.toBe(0);
  });
});

describe("placeLabels: pinned labels never cover each other", () => {
  it("keeps the selection's label in place and slides the walk's pick off it", () => {
    // The walk at obsidian.ts picks TFile, drawn almost on top of it.
    const note = box(300, 300, 420, 330);
    const pick = box(330, 305, 400, 335);
    const out = place([label("pick", pick), label("note", note, { first: true })]);
    expect(out.get("note")).toMatchObject({ dx: 0, dy: 0, hidden: false });
    expect(apart(moved(note, out.get("note")), moved(pick, out.get("pick")))).toBe(true);
  });

  it("slides the shortest way, so the pick stays beside its node", () => {
    const out = place([label("a", box(300, 300, 420, 330), { first: true }), label("b", box(300, 320, 420, 350))]);
    // 14 px down clears it (10 of overlap and the margin); going up would take 34.
    expect(out.get("b")!.dx).toBe(0);
    expect(out.get("b")!.dy).toBeGreaterThan(0);
    expect(out.get("b")!.dy).toBeLessThan(20);
  });

  it("leaves a hovered label under the pointer and slides the others off it", () => {
    const hover = box(300, 300, 420, 330);
    const other = box(310, 305, 430, 335);
    const out = place([label("other", other), label("hover", hover, { stayPut: true })]);
    expect(out.get("hover")).toMatchObject({ dx: 0, dy: 0 });
    expect(apart(hover, moved(other, out.get("other")))).toBe(true);
  });

  it("still keeps pinned labels inside the canvas and off the Group names", () => {
    const name = box(280, 290, 440, 340);
    const out = place([label("a", box(300, 300, 420, 330), { first: true })], [name]);
    expect(apart(name, moved(box(300, 300, 420, 330), out.get("a")))).toBe(true);
    const edge = place([label("b", box(-30, 100, 90, 130))]);
    expect(edge.get("b")!.dx).toBeGreaterThan(0);
  });

  it("leaves out a label that would slide past its reach, and gives its room to the next", () => {
    const here = box(300, 300, 420, 330);
    const items = (reach?: number) => [label("a", here, { first: true }), label("b", here, { reach }), label("c", here)];
    expect(place(items(20)).get("b")).toMatchObject({ dx: 0, dy: 0, hidden: true });
    expect(place(items(60)).get("b")!.hidden).toBe(false);
    expect(Math.abs(place(items(20)).get("c")!.dy)).toBeLessThan(40);
  });

  it("leaves labels that do not touch where they are", () => {
    const out = place([label("a", box(100, 100, 200, 130)), label("b", box(400, 400, 500, 430))]);
    expect(out.get("a")).toMatchObject({ dx: 0, dy: 0 });
    expect(out.get("b")).toMatchObject({ dx: 0, dy: 0 });
  });
});

describe("placeLabels: a budget label steps aside for a pinned one", () => {
  it("hides a budget label a slid pinned label lands on, and keeps the others", () => {
    const out = place([
      label("note", box(300, 300, 420, 330), { first: true }),
      label("pick", box(320, 310, 440, 340)),
      label("under", box(320, 336, 440, 366), { pinned: false }),
      label("far", box(600, 100, 700, 130), { pinned: false }),
    ]);
    expect(out.get("under")!.hidden).toBe(true);
    expect(out.get("far")!.hidden).toBe(false);
    expect(out.get("under")).toMatchObject({ dx: 0, dy: 0 });
  });
});

describe("easeLabelPlacement", () => {
  it("eases toward the place, never past it, and settles there", () => {
    const eased = { dx: 0, dy: 0, alpha: 1 };
    const target = { dx: 0, dy: 40, way: 1, hidden: false };
    expect(easeLabelPlacement(eased, target, 1 / 60)).toBe(true);
    expect(eased.dy).toBeGreaterThan(0);
    expect(eased.dy).toBeLessThan(40);
    let frames = 0;
    while (easeLabelPlacement(eased, target, 1 / 60)) frames += 1;
    expect(eased.dy).toBe(40);
    // About half a second at 60 frames a second.
    expect(frames).toBeLessThan(40);
  });

  it("fades a label that steps aside, and lands a long frame at once", () => {
    const eased = { dx: 0, dy: 0, alpha: 1 };
    expect(easeLabelPlacement(eased, { dx: 0, dy: 0, way: 0, hidden: true }, 5)).toBe(false);
    expect(eased.alpha).toBe(0);
  });
});
