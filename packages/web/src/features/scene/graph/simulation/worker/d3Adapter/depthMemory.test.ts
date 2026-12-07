import { Vector3 } from "three";
import { describe, expect, it } from "vitest";

import { applyDepthOffsets, captureDepthOffsets, type DepthMemoryNode } from "./depthMemory";

const WORLD_XY_NORMAL = { x: 0, y: 0, z: 1 };
const ORIGIN = { x: 0, y: 0, z: 0 };

describe("captureDepthOffsets / applyDepthOffsets (PF4 depth memory)", () => {
  it("world-XY round trip: z=5 captured, flattened to 0, restored to 5", () => {
    const nodes: DepthMemoryNode[] = [{ id: "a", x: 1, y: 2, z: 5 }];

    // Activation: snapshot the signed normal offset (world-XY ⇒ d = z).
    const offsets = captureDepthOffsets(nodes, WORLD_XY_NORMAL, ORIGIN);
    expect(offsets.get("a")).toBeCloseTo(5, 6);

    // Flatten onto the plane (the plane constraint drives d → 0).
    nodes[0].z = 0;

    // Deactivation: restore depth.
    applyDepthOffsets(nodes, offsets, WORLD_XY_NORMAL, ORIGIN);
    expect(nodes[0].z).toBeCloseTo(5, 6);
    // In-plane components are untouched.
    expect(nodes[0].x).toBeCloseTo(1, 6);
    expect(nodes[0].y).toBeCloseTo(2, 6);
  });

  it("a node added while flat (no stored offset) stays in-plane at 0", () => {
    const captured: DepthMemoryNode[] = [{ id: "a", x: 0, y: 0, z: 5 }];
    const offsets = captureDepthOffsets(captured, WORLD_XY_NORMAL, ORIGIN);

    // On 3D re-entry the flattened set contains a NEW node "b" with no memory.
    const flattened: DepthMemoryNode[] = [
      { id: "a", x: 0, y: 0, z: 0 },
      { id: "b", x: 3, y: 4, z: 0 },
    ];
    applyDepthOffsets(flattened, offsets, WORLD_XY_NORMAL, ORIGIN);

    expect(flattened[0].z).toBeCloseTo(5, 6); // remembered
    expect(flattened[1].z).toBeCloseTo(0, 6); // untouched → re-inflates from 0
    expect(flattened[1].x).toBeCloseTo(3, 6);
    expect(flattened[1].y).toBeCloseTo(4, 6);
  });

  it("removed nodes are ignored: only present ids are restored", () => {
    const captured: DepthMemoryNode[] = [
      { id: "a", x: 0, y: 0, z: 5 },
      { id: "gone", x: 0, y: 0, z: 9 },
    ];
    const offsets = captureDepthOffsets(captured, WORLD_XY_NORMAL, ORIGIN);
    expect(offsets.size).toBe(2);

    const present: DepthMemoryNode[] = [{ id: "a", x: 0, y: 0, z: 0 }];
    // No node to restore "gone" onto, simply not applied, no throw.
    expect(() => applyDepthOffsets(present, offsets, WORLD_XY_NORMAL, ORIGIN)).not.toThrow();
    expect(present[0].z).toBeCloseTo(5, 6);
  });

  it("oblique frame: offset restores along the tilted normal, through the origin", () => {
    // Tilted, normalized normal and a non-zero origin on the plane.
    const normal = new Vector3(1, 1, 1).normalize();
    const n = { x: normal.x, y: normal.y, z: normal.z };
    const origin = { x: 2, y: 0, z: -1 };

    const start = { id: "a", x: 4, y: 1, z: 3 };
    const offsets = captureDepthOffsets([start], n, origin);
    const stored = offsets.get("a")!;

    // Flatten onto the oblique plane: p' = p − d·n so n·(p'−o) = 0.
    const d = n.x * (start.x - origin.x) + n.y * (start.y - origin.y) + n.z * (start.z - origin.z);
    expect(stored).toBeCloseTo(d, 6);
    const flat: DepthMemoryNode = {
      id: "a",
      x: start.x - d * n.x,
      y: start.y - d * n.y,
      z: start.z - d * n.z,
    };
    // Sanity: the flattened point is on the plane.
    const dFlat = n.x * (flat.x! - origin.x) + n.y * (flat.y! - origin.y) + n.z * (flat.z! - origin.z);
    expect(dFlat).toBeCloseTo(0, 6);

    applyDepthOffsets([flat], offsets, n, origin);

    // Restored offset matches the stored one along the normal...
    const dRestored =
      n.x * (flat.x! - origin.x) + n.y * (flat.y! - origin.y) + n.z * (flat.z! - origin.z);
    expect(dRestored).toBeCloseTo(stored, 6);
    // ...and the full position returns to the pre-flatten point.
    expect(flat.x).toBeCloseTo(start.x, 6);
    expect(flat.y).toBeCloseTo(start.y, 6);
    expect(flat.z).toBeCloseTo(start.z, 6);
  });

  it("restore is idempotent when already at the stored depth (no drift)", () => {
    const nodes: DepthMemoryNode[] = [{ id: "a", x: 1, y: 1, z: 5 }];
    const offsets = captureDepthOffsets(nodes, WORLD_XY_NORMAL, ORIGIN);
    // Apply without flattening: node is already at d=5, delta≈0 → no move.
    applyDepthOffsets(nodes, offsets, WORLD_XY_NORMAL, ORIGIN);
    expect(nodes[0].z).toBeCloseTo(5, 6);
    applyDepthOffsets(nodes, offsets, WORLD_XY_NORMAL, ORIGIN);
    expect(nodes[0].z).toBeCloseTo(5, 6);
  });

  it("captures undefined coordinates as 0", () => {
    const offsets = captureDepthOffsets([{ id: "a" }], WORLD_XY_NORMAL, ORIGIN);
    expect(offsets.get("a")).toBe(0);
  });
});
