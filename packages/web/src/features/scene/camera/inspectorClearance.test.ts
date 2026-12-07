import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";

import { clearInspectedNode, inspectorClearance } from "./inspectorClearance";

import type { SceneObstructions, SceneRect } from "@/features/shell/obstructions/sceneObstructions";
import type { CameraDirectorApi } from "@/shared/types/camera";

const DOCK: SceneRect = { x: 1000, y: 60, width: 400, height: 700 };

describe("inspectorClearance", () => {
  it("is 0 for a node left of the dock and its margin", () => {
    expect(inspectorClearance({ x: 600, y: 300 }, DOCK, 40)).toBe(0);
    expect(inspectorClearance({ x: 959, y: 300 }, DOCK, 40)).toBe(0);
  });

  it("is how far left a node under the dock must move to sit one margin before it", () => {
    expect(inspectorClearance({ x: 1100, y: 300 }, DOCK, 40)).toBe(140);
    // Inside the margin band counts as covered too.
    expect(inspectorClearance({ x: 980, y: 300 }, DOCK, 40)).toBe(20);
  });

  it("is 0 for a node above or below the dock's rows", () => {
    expect(inspectorClearance({ x: 1100, y: 20 }, DOCK, 40)).toBe(0);
    expect(inspectorClearance({ x: 1100, y: 900 }, DOCK, 40)).toBe(0);
  });

  it("is 0 when the dock is not showing", () => {
    expect(inspectorClearance({ x: 1100, y: 300 }, null, 40)).toBe(0);
  });
});

/** 1440 x 800 canvas, camera 1000 units from the origin looking down -z. */
const setup = () => {
  const camera = new PerspectiveCamera(50, 1440 / 800, 1, 100000);
  camera.position.set(0, 0, 1000);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const truck = vi.fn().mockResolvedValue(undefined);
  const isMoving = vi.fn().mockReturnValue(false);
  const director = {
    shiftFocalOffset: truck,
    isMoving,
    getControls: () => ({ camera }),
  } as unknown as CameraDirectorApi;
  const obstructions: SceneObstructions = {
    width: 1440,
    height: 800,
    top: 60,
    bottom: 760,
    rightDock: { x: 1040, y: 60, width: 400, height: 700 },
  };
  /** World x that lands at screen x `px` for a node at the origin plane. */
  const worldXAt = (px: number) => {
    const halfHeight = 1000 * Math.tan((50 * Math.PI) / 360);
    return ((px - 720) / 400) * halfHeight; // 400 = half the canvas height
  };
  const base = {
    nodeId: "n",
    director,
    positionOf: (id: string) => (id === "n" ? { x: worldXAt(1200), y: 0, z: 0 } : null),
    obstructions,
    isGestureActive: () => false,
    controlsEnabled: () => true,
  };
  return { camera, truck, isMoving, base, worldXAt, obstructions };
};

describe("clearInspectedNode", () => {
  it("shifts the focal offset right (the node left on screen) by the overlap, in world units", () => {
    const { truck, base, worldXAt } = setup();
    const shift = clearInspectedNode(base);
    // Node at x 1200 must reach 1040 - margin (48): 208 px.
    expect(shift).toBe(208);
    expect(truck).toHaveBeenCalledTimes(1);
    const [x, transition] = truck.mock.calls[0] as [number, boolean];
    expect(x).toBeGreaterThan(0);
    expect(transition).toBe(true);
    // 208 px at this depth is 208 / 400 half-heights.
    const expected = worldXAt(720 + 208) - worldXAt(720);
    expect(x).toBeCloseTo(expected, 3);
  });

  it("lands the node one margin left of the dock once the focal offset is applied", () => {
    const { camera, truck, base } = setup();
    clearInspectedNode(base);
    const [x] = truck.mock.calls[0];
    // A focal offset shifts the camera along its right axis, the target stays put.
    camera.position.x += x;
    camera.updateMatrixWorld(true);
    const node = base.positionOf("n")!;
    const ndc = new Vector3(node.x, node.y, node.z).project(camera);
    expect(((ndc.x + 1) / 2) * 1440).toBeCloseTo(1040 - 48, 1);
  });

  it("does nothing for a node the dock does not cover", () => {
    const { truck, base, worldXAt } = setup();
    const shift = clearInspectedNode({ ...base, positionOf: () => ({ x: worldXAt(500), y: 0, z: 0 }) });
    expect(shift).toBe(0);
    expect(truck).not.toHaveBeenCalled();
  });

  it("does nothing while the person is dragging or zooming the camera", () => {
    const { truck, base } = setup();
    expect(clearInspectedNode({ ...base, isGestureActive: () => true })).toBe(0);
    expect(truck).not.toHaveBeenCalled();
  });

  it("does nothing while the camera is mid-transition (a fly-to or a focus chain)", () => {
    const { truck, isMoving, base } = setup();
    isMoving.mockReturnValue(true);
    expect(clearInspectedNode(base)).toBe(0);
    expect(truck).not.toHaveBeenCalled();
  });

  it("passes the transition choice through (reduced motion asks for none)", () => {
    const { truck, base } = setup();
    clearInspectedNode({ ...base, enableTransition: false });
    expect(truck.mock.calls[0][1]).toBe(false);
  });

  it("does nothing while the camera controls are locked", () => {
    const { truck, base } = setup();
    expect(clearInspectedNode({ ...base, controlsEnabled: () => false })).toBe(0);
    expect(truck).not.toHaveBeenCalled();
  });

  it("does nothing without a director, a node position, or a measured dock", () => {
    const { truck, base } = setup();
    expect(clearInspectedNode({ ...base, director: null })).toBe(0);
    expect(clearInspectedNode({ ...base, positionOf: () => null })).toBe(0);
    expect(clearInspectedNode({ ...base, obstructions: null })).toBe(0);
    expect(clearInspectedNode({ ...base, obstructions: { ...base.obstructions, rightDock: null } })).toBe(0);
    expect(truck).not.toHaveBeenCalled();
  });

  it("leaves a phone alone, where the dock takes the whole width", () => {
    const { truck, base } = setup();
    const phone = { ...base.obstructions, rightDock: { x: 0, y: 60, width: 1440, height: 700 } };
    expect(clearInspectedNode({ ...base, obstructions: phone })).toBe(0);
    expect(truck).not.toHaveBeenCalled();
  });

  it("does nothing for a node behind the camera", () => {
    const { truck, base } = setup();
    expect(clearInspectedNode({ ...base, positionOf: () => ({ x: 0, y: 0, z: 5000 }) })).toBe(0);
    expect(truck).not.toHaveBeenCalled();
  });

  it("keeps the orbit target: no truck, no rotation, no zoom calls", () => {
    const { base } = setup();
    const extra = vi.fn();
    const director = { ...base.director, rotateTo: extra, dollyTo: extra, zoomTo: extra, truck: extra } as CameraDirectorApi;
    clearInspectedNode({ ...base, director });
    expect(extra).not.toHaveBeenCalled();
  });
});
