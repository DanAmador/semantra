import { Matrix4, PerspectiveCamera } from "three";
import { describe, expect, it } from "vitest";

import {
  NAME_ANCHOR_STRIDE,
  measureNameAnchors,
  nameCandidatesFor,
  projectNameAnchor,
  viewsClose,
} from "./territoryNameAnchors";
import type { TerritoryNameEntry } from "./territoryNames";

const pool = (points: Array<[number, number, number, number]>) => {
  const positions = new Float32Array(points.length * 4);
  points.forEach((point, slot) => positions.set(point, slot * 4));
  return positions;
};

describe("measureNameAnchors", () => {
  it("gives each group the centroid, spread and count of its visible members", () => {
    const positions = pool([
      [0, 0, 0, 1],
      [10, 0, 0, 1],
      [20, 0, 0, 1],
      [100, 100, 0, 1],
      [500, 500, 500, 0], // hidden: opacity 0
      [7, 7, 7, 1], // no group
    ]);
    const groupOfSlot = new Float32Array([0, 0, 0, 1, 1, -1]);
    const anchors = measureNameAnchors({ positions, groupOfSlot, slotCount: 6, groupCount: 2, pad: 5 });
    const a = anchors.subarray(0, NAME_ANCHOR_STRIDE);
    const b = anchors.subarray(NAME_ANCHOR_STRIDE, NAME_ANCHOR_STRIDE * 2);
    expect([...a.subarray(0, 3)]).toEqual([10, 0, 0]);
    // Spread: most members' distance from the centroid (10), plus the pad.
    expect(a[3]).toBe(15);
    expect(a[4]).toBe(3);
    expect([...b.subarray(0, 3)]).toEqual([100, 100, 0]);
    expect(b[3]).toBe(5);
    expect(b[4]).toBe(1);
  });

  it("reports no visible members for a group whose nodes are all hidden", () => {
    const anchors = measureNameAnchors({
      positions: pool([[1, 2, 3, 0]]),
      groupOfSlot: new Float32Array([0]),
      slotCount: 1,
      groupCount: 1,
      pad: 0,
    });
    expect(anchors[4]).toBe(0);
  });

  it("maps slots to families through a region-to-family table", () => {
    const anchors = measureNameAnchors({
      positions: pool([
        [0, 0, 0, 1],
        [4, 0, 0, 1],
      ]),
      groupOfSlot: new Float32Array([0, 1]),
      slotCount: 2,
      groupCount: 1,
      pad: 0,
      remap: [0, 0],
    });
    expect([...anchors.subarray(0, 5)]).toEqual([2, 0, 0, 2, 2]);
  });
});

describe("projectNameAnchor", () => {
  const camera = new PerspectiveCamera(50, 2, 0.1, 10000);
  camera.position.set(0, 0, 500);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const viewProjection = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const viewport = { width: 1000, height: 500 };

  it("puts a centred group at the screen centre, its spread in pixels", () => {
    const anchor = new Float32Array([0, 0, 0, 50, 4]);
    const screen = projectNameAnchor(anchor, 0, viewProjection.elements, camera.projectionMatrix.elements[5]!, viewport);
    expect(screen).not.toBeNull();
    expect(screen!.x).toBeCloseTo(500);
    expect(screen!.y).toBeCloseTo(250);
    // 50 world units at 500 away with a 50 degree vertical field of view on a 500 px tall canvas.
    expect(screen!.radius).toBeCloseTo((50 / (500 * Math.tan((25 * Math.PI) / 180))) * 250, 3);
  });

  it("grows as the camera comes closer (semantic zoom's input)", () => {
    const anchor = new Float32Array([0, 0, 0, 50, 4]);
    const near = new PerspectiveCamera(50, 2, 0.1, 10000);
    near.position.set(0, 0, 250);
    near.lookAt(0, 0, 0);
    near.updateMatrixWorld();
    const nearVp = new Matrix4().multiplyMatrices(near.projectionMatrix, near.matrixWorldInverse);
    const far = projectNameAnchor(anchor, 0, viewProjection.elements, camera.projectionMatrix.elements[5]!, viewport)!;
    const close = projectNameAnchor(anchor, 0, nearVp.elements, near.projectionMatrix.elements[5]!, viewport)!;
    expect(close.radius).toBeCloseTo(far.radius * 2, 3);
  });

  it("can write into a scratch object, so following the camera allocates nothing", () => {
    const anchor = new Float32Array([0, 0, 0, 50, 4]);
    const out = { x: -1, y: -1, radius: -1 };
    const screen = projectNameAnchor(anchor, 0, viewProjection.elements, camera.projectionMatrix.elements[5]!, viewport, out);
    expect(screen).toBe(out);
    expect(out.x).toBeCloseTo(500);
    expect(out.y).toBeCloseTo(250);
  });

  it("returns null behind the camera or with nothing visible", () => {
    expect(
      projectNameAnchor(new Float32Array([0, 0, 900, 50, 4]), 0, viewProjection.elements, 1, viewport),
    ).toBeNull();
    expect(projectNameAnchor(new Float32Array([0, 0, 0, 50, 0]), 0, viewProjection.elements, 1, viewport)).toBeNull();
  });
});

describe("nameCandidatesFor: the names, measured on screen", () => {
  const camera = new PerspectiveCamera(50, 2, 0.1, 10000);
  camera.position.set(0, 0, 500);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const view = {
    viewProjection: new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements,
    projectionScaleY: camera.projectionMatrix.elements[5]!,
    width: 1000,
    height: 500,
  };
  // Family 0 holds regions 0 and 1; region 1 has nothing visible.
  const regions = new Float32Array([-50, 0, 0, 20, 6, 0, 0, 0, 0, 0]);
  const families = new Float32Array([-50, 0, 0, 80, 6]);
  const entries: TerritoryNameEntry[] = [
    { key: "f:a", text: "a", tier: "family", count: 9, target: { kind: "family", index: 0 } },
    { key: "g:x", text: "x", tier: "inner", count: 6, target: { kind: "region", index: 0 } },
    { key: "g:y", text: "y", tier: "inner", count: 3, target: { kind: "region", index: 1 } },
  ];

  it("gives each visible name its screen spot, size and visible count, and its family's size to an inner name", () => {
    const { candidates, screen } = nameCandidatesFor(entries, { regions, families }, [0, 0], view, "g:x");
    expect(candidates.map((candidate) => candidate.key)).toEqual(["f:a", "g:x"]);
    const [family, inner] = candidates as [(typeof candidates)[number], (typeof candidates)[number]];
    expect(family.count).toBe(6);
    expect(inner.parentRadius).toBeCloseTo(family.radius);
    expect(inner.hot).toBe(true);
    expect(family.hot).toBe(false);
    expect(screen.get("g:x")).toMatchObject({ x: inner.x, y: inner.y });
  });
});

describe("viewsClose: when the camera counts as at rest for placing names", () => {
  const cameraAt = (x: number, z: number, lookX = 0) => {
    const camera = new PerspectiveCamera(50, 2, 0.1, 10000);
    camera.position.set(x, 0, z);
    camera.lookAt(lookX, 0, 0);
    camera.updateMatrixWorld();
    return camera.matrixWorldInverse.elements;
  };

  it("ignores the sub-pixel creep at the end of a damped camera move", () => {
    expect(viewsClose(cameraAt(0, 1000), cameraAt(0.01, 1000))).toBe(true);
    expect(viewsClose(cameraAt(0, 1000), cameraAt(0, 1000.05))).toBe(true);
  });

  it("sees a real pan, dolly or turn", () => {
    expect(viewsClose(cameraAt(0, 1000), cameraAt(5, 1000))).toBe(false);
    expect(viewsClose(cameraAt(0, 1000), cameraAt(0, 1010))).toBe(false);
    expect(viewsClose(cameraAt(0, 1000), cameraAt(0, 1000, 20))).toBe(false);
  });
});
