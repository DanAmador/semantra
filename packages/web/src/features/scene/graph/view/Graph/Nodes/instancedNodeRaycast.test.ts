import type { InstancedMesh, Intersection } from "three";
import { OrthographicCamera, PerspectiveCamera, Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";

import { createInstancedNodeRaycast, getNodePickRadius, pickNearestNodeOnRay } from "./instancedNodeRaycast";
import type { NodeGpuPool } from "./NodeGpuPool";
import { computeDegreeScale, foldHubScale } from "./runtime/computeDegreeScale";

import type { SimulationNode } from "@/features/scene/graph/simulation/state";
import { browserHost } from "@/shared/host/browserHost";
import { setHost } from "@/shared/host/currentHost";

const createRaycaster = () => {
  const raycaster = new Raycaster();
  raycaster.ray.origin.set(0, 0, 0);
  raycaster.ray.direction.set(0, 0, -1);
  raycaster.near = 0;
  raycaster.far = Infinity;
  return raycaster;
};

/** A ray as the orthographic lens casts it: straight down -z from the cursor at (x, y). */
const parallelRayAt = (x: number, y: number) => {
  const raycaster = createRaycaster();
  raycaster.camera = new OrthographicCamera();
  raycaster.ray.origin.set(x, y, 100);
  return raycaster;
};

/** A ray as the perspective lens casts it: from the eye at the origin through (x, y, -1). */
const eyeRayThrough = (x: number, y: number) => {
  const raycaster = createRaycaster();
  raycaster.camera = new PerspectiveCamera();
  raycaster.ray.direction.set(x, y, -1).normalize();
  return raycaster;
};

describe("pickNearestNodeOnRay", () => {
  it("returns the nearest node within its radius", () => {
    const hit = pickNearestNodeOnRay({
      raycaster: createRaycaster(),
      nodes: [
        { x: 0, y: 0, z: -20, radius: 2 },
        { x: 0, y: 0, z: -10, radius: 2 },
      ],
    });

    expect(hit?.instanceId).toBe(1);
    expect(hit?.distance).toBe(10);
  });

  it("returns null when every node is outside its pick radius", () => {
    const hit = pickNearestNodeOnRay({
      raycaster: createRaycaster(),
      nodes: [{ x: 10, y: 0, z: -10, radius: 2 }],
    });

    expect(hit).toBeNull();
  });

  it("ignores nodes behind the ray origin", () => {
    const hit = pickNearestNodeOnRay({
      raycaster: createRaycaster(),
      nodes: [{ x: 0, y: 0, z: 10, radius: 20 }],
    });

    expect(hit).toBeNull();
  });

  it("between targets equally near the cursor, returns the one nearest along the ray", () => {
    const hit = pickNearestNodeOnRay({
      raycaster: parallelRayAt(0, 0),
      nodes: [
        { x: 1, y: 0, z: -30, radius: 4 },
        { x: 1, y: 0, z: -5, radius: 4 },
        { x: 1, y: 0, z: -15, radius: 4 },
      ],
    });

    expect(hit?.instanceId).toBe(1);
    expect(new Vector3(hit!.point.x, hit!.point.y, hit!.point.z).z).toBe(-5);
  });
});

/**
 * Hit targets are several times the dots they stand for, so in a dense layout they overlap (#207).
 * The pointer is on the node whose centre is nearest the cursor, not on the one in front.
 */
describe("which node wins where hit targets overlap", () => {
  // Two targets of radius 10 whose centres are 8 apart on screen: `front` is nearer the camera.
  const front = { x: 0, y: 0, z: -10, radius: 10 };
  const behind = { x: 8, y: 0, z: -40, radius: 10 };

  it("with the cursor on the farther node's centre, the farther node wins", () => {
    expect(pickNearestNodeOnRay({ raycaster: parallelRayAt(8, 0), nodes: [front, behind] })?.instanceId).toBe(1);
    // The order the nodes come in does not matter.
    expect(pickNearestNodeOnRay({ raycaster: parallelRayAt(8, 0), nodes: [behind, front] })?.instanceId).toBe(0);
  });

  it("with the cursor between them, the one whose centre is nearer the cursor wins, whatever its depth", () => {
    expect(pickNearestNodeOnRay({ raycaster: parallelRayAt(3, 0), nodes: [front, behind] })?.instanceId).toBe(0);
    expect(pickNearestNodeOnRay({ raycaster: parallelRayAt(5, 0), nodes: [front, behind] })?.instanceId).toBe(1);
  });

  it("exactly halfway, depth decides: the one nearer the camera", () => {
    expect(pickNearestNodeOnRay({ raycaster: parallelRayAt(4, 0), nodes: [front, behind] })?.instanceId).toBe(0);
    expect(pickNearestNodeOnRay({ raycaster: parallelRayAt(4, 0), nodes: [behind, front] })?.instanceId).toBe(1);
  });

  it("a larger target does not win over a nearer centre", () => {
    const hub = { x: 0, y: 0, z: -10, radius: 30 };
    const leaf = { x: 12, y: 0, z: -40, radius: 10 };
    expect(pickNearestNodeOnRay({ raycaster: parallelRayAt(9, 0), nodes: [hub, leaf] })?.instanceId).toBe(1);
  });

  it("still misses when the cursor is outside every target", () => {
    expect(pickNearestNodeOnRay({ raycaster: parallelRayAt(30, 0), nodes: [front, behind] })).toBeNull();
  });

  it("under the perspective lens, near the cursor means near it on screen: distance over depth", () => {
    // `near` sits 2 units off the ray at depth 10 (a fifth of its depth); `far` 4 units off at depth
    // 100 (a twenty-fifth): on screen the far one is the nearer to the cursor.
    const near = { x: 2, y: 0, z: -10, radius: 6 };
    const far = { x: 4, y: 0, z: -100, radius: 6 };
    expect(pickNearestNodeOnRay({ raycaster: eyeRayThrough(0, 0), nodes: [near, far] })?.instanceId).toBe(1);
    // Dead on the near one's centre, the near one.
    expect(pickNearestNodeOnRay({ raycaster: eyeRayThrough(0.2, 0), nodes: [near, far] })?.instanceId).toBe(0);
  });

  it("the mesh's own raycast follows the same rule", () => {
    const nodes = new Map<string, Pick<SimulationNode, "id" | "edgeCount">>([
      ["front", { id: "front", edgeCount: 1 }],
      ["behind", { id: "behind", edgeCount: 1 }],
    ]);
    const ids = ["front", "behind"];
    // Pool layout: x, y, z, opacity per slot. Both targets have the leaf radius (15.4), centres 8 apart.
    const positionData = new Float32Array([0, 0, -10, 1, 8, 0, -40, 1]);
    const pool = {
      positionData,
      getHighWaterMark: () => ids.length,
      getNodeIdAtSlot: (slot: number) => ids[slot] ?? null,
    } as unknown as NodeGpuPool;
    const raycast = createInstancedNodeRaycast({
      getPool: () => pool,
      getNodeById: (nodeId) => nodes.get(nodeId) as SimulationNode | undefined,
    });
    const mesh = {} as InstancedMesh;
    const pick = (x: number) => {
      const intersects: Intersection[] = [];
      raycast.call(mesh, parallelRayAt(x, 0), intersects);
      return intersects;
    };

    expect(pick(8)).toHaveLength(1);
    expect(pick(8)[0].instanceId).toBe(1);
    // The distance reported is still how far along the ray the winner sits (R3F orders hits by it).
    expect(pick(8)[0].distance).toBe(140);
    expect(pick(0)[0].instanceId).toBe(0);
    expect(pick(5)[0].instanceId).toBe(1);
    expect(pick(3)[0].instanceId).toBe(0);
    expect(pick(60)).toHaveLength(0);
  });
});

describe("createInstancedNodeRaycast and a collapsed Group", () => {
  const nodes = new Map<string, Partial<SimulationNode>>([["member", { id: "member", edgeCount: 1, foldedInto: "hub" } as Partial<SimulationNode>]]);
  const pool = {
    positionData: new Float32Array([0, 0, -10, 1]),
    getHighWaterMark: () => 1,
    getNodeIdAtSlot: () => "member",
  } as unknown as NodeGpuPool;
  const hits = () => {
    const raycast = createInstancedNodeRaycast({ getPool: () => pool, getNodeById: (id) => nodes.get(id) as SimulationNode | undefined });
    const intersects: Intersection[] = [];
    raycast.call({} as InstancedMesh, parallelRayAt(0, 0), intersects);
    return intersects.length;
  };

  it("takes no click on a hidden member in a host's pane", () => {
    const undo = setHost({ ...browserHost, preferredLayout: "thin" });
    expect(hits()).toBe(0);
    undo();
    // The web app is left as it was.
    expect(hits()).toBe(1);
  });
});

describe("getNodePickRadius", () => {
  // The hit radius must stay derived from the SAME degree curve the render path
  // uses (computeDegreeScale), so a node's clickable target tracks its rendered
  // size. This locks the raycast-local padding (*4*1.4, floored at 8) on top of
  // the shared curve across a range of edge counts.
  it.each([1, 2, 3, 5, 8, 13, 21, 50, 100, 1000])(
    "radius for edgeCount=%i equals computeDegreeScale-derived radius",
    (edgeCount) => {
      const expected = Math.max(8, computeDegreeScale(edgeCount) * 4 * 1.4);
      expect(getNodePickRadius({ edgeCount })).toBe(expected);
    }
  );

  it("uses frozenVisualEdgeCount when the node is collapsed", () => {
    const expected = Math.max(8, computeDegreeScale(7) * 4 * 1.4);
    expect(
      getNodePickRadius({ edgeCount: 100, frozenVisualEdgeCount: 7, isCollapsed: true })
    ).toBe(expected);
  });

  it("grows with the members a folded Group's hub holds, so the target matches the drawn size", () => {
    const expected = Math.max(8, computeDegreeScale(3) * foldHubScale(40) * 4 * 1.4);
    expect(getNodePickRadius({ edgeCount: 3, foldMemberCount: 40 })).toBe(expected);
    expect(getNodePickRadius({ edgeCount: 3, foldMemberCount: 40 })).toBeGreaterThan(getNodePickRadius({ edgeCount: 3 }));
    // A busy node is at the degree curve's cap, and a hub still grows past it.
    expect(getNodePickRadius({ edgeCount: 50, foldMemberCount: 40 })).toBeGreaterThan(getNodePickRadius({ edgeCount: 50 }));
  });

  it("floors low-degree nodes at the minimum pick radius", () => {
    // computeDegreeScale(1) * 4 * 1.4 ≈ 12.6 > 8, so the floor only bites for
    // degenerate inputs; assert the floor is honored, not exceeded downward.
    expect(getNodePickRadius({ edgeCount: 1 })).toBeGreaterThanOrEqual(8);
  });
});

describe("createInstancedNodeRaycast's floor on screen", () => {
  // One leaf (world target radius 15.4) 10 000 units down -z, seen through a 90 degree lens on an
  // 800 px canvas: 25 world units a pixel, so its own target is under a pixel across.
  const setup = (getScreenFloor?: () => { viewportHeightPx: number; floorPx: number }) => {
    const nodes = new Map<string, Pick<SimulationNode, "id" | "edgeCount">>([["leaf", { id: "leaf", edgeCount: 1 }]]);
    const pool = {
      positionData: new Float32Array([0, 0, -10_000, 1]),
      getHighWaterMark: () => 1,
      getNodeIdAtSlot: () => "leaf",
    } as unknown as NodeGpuPool;
    const raycast = createInstancedNodeRaycast({
      getPool: () => pool,
      getNodeById: (nodeId) => nodes.get(nodeId) as SimulationNode | undefined,
      getScreenFloor,
    });
    const camera = new PerspectiveCamera(90, 1, 0.1, 100_000);
    camera.updateProjectionMatrix();
    // A ray `px` pixels right of the leaf's centre on screen.
    return (px: number) => {
      const raycaster = createRaycaster();
      raycaster.camera = camera;
      raycaster.ray.direction.set((px * 25) / 10_000, 0, -1).normalize();
      const intersects: Intersection[] = [];
      raycast.call({} as InstancedMesh, raycaster, intersects);
      return intersects.length;
    };
  };

  it("gives a finger a target of the floor's size however far the node is", () => {
    const tapAt = setup(() => ({ viewportHeightPx: 800, floorPx: 22 }));
    expect(tapAt(0)).toBe(1);
    expect(tapAt(20)).toBe(1);
    expect(tapAt(30)).toBe(0);
  });

  it("without a floor, keeps the target its world size", () => {
    const tapAt = setup();
    expect(tapAt(0)).toBe(1);
    expect(tapAt(5)).toBe(0);
  });
});
