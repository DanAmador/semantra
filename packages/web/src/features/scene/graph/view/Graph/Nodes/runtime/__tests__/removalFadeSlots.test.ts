import { Color, Object3D } from "three";
import { describe, expect, it, vi } from "vitest";

import type { NodeUpdateBatch } from "../../../Coordinator/types";
import { NodeGpuPool } from "../../NodeGpuPool";
import { applyNodeGeometryUpdates, type NodeGeometryFrameState } from "../applyNodeGeometryUpdates";
import { writeRemovalFadeOpacities } from "../removalFadeSlots";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import { REMOVAL_FADE_MS, RemovalFades } from "@/features/scene/graph/view/Graph/projection/removalFades";
import type { NodeObject } from "@/shared/types/graphData";
import type { NodeStyle } from "@/shared/types/visualState";

const emptyBatch = (): NodeUpdateBatch => ({
  colors: new Map(),
  opacities: new Map(),
  emissives: new Map(),
  scales: new Map(),
  labelScales: new Map(),
  needsTextureUpdate: false,
  needsMatrixUpdate: false,
  needsColorUpdate: false,
  needsLabelUpdate: false,
});

const STYLE = { opacity: 1, emissive: 0, sizeMultiplier: 1, labelScale: 0, state: "default" } as unknown as NodeStyle;

/**
 * The render side of a removal fade, frame by frame, minus R3F: the real pool and
 * `applyNodeGeometryUpdates` over a stub mesh, with the projection's node list and the simulation's
 * positions set by hand the way the pipeline hands them over.
 */
const renderHarness = () => {
  let time = 10_000;
  const fades = new RemovalFades({ enabled: true, now: () => time });
  const pool = new NodeGpuPool(16);
  const mesh = {
    count: 0,
    setMatrixAt: vi.fn(),
    setColorAt: vi.fn(),
    instanceMatrix: { needsUpdate: false },
    instanceColor: null,
    material: undefined,
  };
  const state: NodeGeometryFrameState = {
    lastActiveNodeCount: 0,
    lastAppliedPositionSequence: -1,
    lastMappedSimulationGeneration: null,
    lastMesh: null,
    lastPoolGeneration: 0,
    visualStyleDirty: true,
    nodeColorsDirty: false,
    projectionOpacityDirty: false,
    nodePositionVersion: 0,
  };
  let sequence = 0;
  let generation = 0;

  /** One frame: the projection holds `nodeIds`; the simulation laid out `laidOut` at `spots`. */
  const frame = (nodeIds: string[], laidOut: Record<string, [number, number, number]> = {}) => {
    fades.tick();
    const simIds = Object.keys(laidOut);
    const positions = new Float32Array(simIds.length * 4);
    simIds.forEach((id, index) => positions.set([...laidOut[id]!, 0], index * 4));
    sequence += 1;
    generation += 1;
    applyNodeGeometryUpdates({
      mesh: mesh as never,
      pool,
      nodes: nodeIds.map((id) => ({ id }) as NodeObject<BrainNodeAttributes>),
      batch: emptyBatch(),
      getNodeStyle: () => STYLE,
      getNodeTypeColor: () => "#000000",
      simulationLayout: {
        generation,
        nodeIds: simIds,
        nodeIndexById: new Map(simIds.map((id, index) => [id, index])),
        positions,
      },
      latestRenderPositions: positions,
      latestRenderSequence: sequence,
      nodeStride: 4,
      state,
      tempObject: new Object3D(),
      tempColor: new Color(),
      removalFades: fades,
    });
  };

  const drawn = (nodeId: string) => {
    const slot = pool.getDrawnSlot(nodeId);
    return slot === undefined ? null : Array.from(pool.positionData.slice(slot * 4, slot * 4 + 4));
  };

  return {
    fades,
    pool,
    mesh,
    state,
    frame,
    drawn,
    advance: (ms: number) => {
      time += ms;
    },
  };
};

describe("removal fades on the render side (#75)", () => {
  it("keeps a removed node drawn where it was, fading, then lets its slot go", () => {
    const { fades, pool, mesh, frame, drawn, advance } = renderHarness();
    frame(["a", "b"], { a: [10, 0, 0], b: [20, 5, 0] });
    const slot = pool.getSlot("b");

    // The projection's removal pass takes b out and registers it.
    fades.begin(new Set(["b"]), []);
    frame(["a"], { a: [10, 0, 0] });

    expect(pool.getSlot("b")).toBeUndefined();
    expect(pool.getGhostSlot("b")).toBe(slot);
    expect(drawn("b")).toEqual([20, 5, 0, 1]);
    expect(mesh.count).toBe(2);

    advance(REMOVAL_FADE_MS / 2);
    frame(["a"], { a: [10, 0, 0] });
    expect(drawn("b")?.[3]).toBeCloseTo(0.75);
    // It stays where it left, whatever the simulation does now.
    expect(drawn("b")?.slice(0, 3)).toEqual([20, 5, 0]);

    advance(REMOVAL_FADE_MS / 2);
    frame(["a"], { a: [10, 0, 0] });
    expect(drawn("b")).toBeNull();
    expect(pool.getGhostCount()).toBe(0);
    expect(mesh.count).toBe(1);
  });

  // The edge buffers and the territories rebuild when the nodes' slots change
  // (`nodePositionVersion`). A ghost let go moves no node.
  it("lets a ghost go without saying the nodes' slots changed", () => {
    const { fades, pool, mesh, state, frame, advance } = renderHarness();
    frame(["a", "b"], { a: [10, 0, 0], b: [20, 5, 0] });
    fades.begin(new Set(["b"]), []);
    frame(["a"], { a: [10, 0, 0] });
    const slotsVersion = state.nodePositionVersion;
    const uploads = pool.positionTexture.version;

    advance(REMOVAL_FADE_MS);
    frame(["a"], { a: [10, 0, 0] });

    expect(pool.getGhostCount()).toBe(0);
    expect(state.nodePositionVersion).toBe(slotsVersion);
    // The cleared slot still reaches the GPU, and the mesh stops drawing it.
    expect(pool.positionTexture.version).toBeGreaterThan(uploads);
    expect(mesh.count).toBe(1);
  });

  it("brings a node back at once, in its slot and at its spot, when it returns mid-fade", () => {
    const { fades, pool, frame, drawn, advance } = renderHarness();
    frame(["a", "b"], { a: [10, 0, 0], b: [20, 5, 0] });
    const slot = pool.getSlot("b");
    fades.begin(new Set(["b"]), []);
    frame(["a"], { a: [10, 0, 0] });
    advance(REMOVAL_FADE_MS / 2);
    frame(["a"], { a: [10, 0, 0] });

    // A query brings it back: the projection cancels the ghost; the simulation has not laid it
    // out yet (it seeds it at its remembered place on its next rebuild).
    fades.cancelNode("b");
    frame(["a", "b"], { a: [10, 0, 0] });

    expect(pool.getSlot("b")).toBe(slot);
    expect(pool.getGhostCount()).toBe(0);
    // Whole again, and where it was, not at the origin.
    expect(drawn("b")).toEqual([20, 5, 0, 1]);
  });

  it("lets a removed node go at once when nothing registered it to fade", () => {
    const { pool, frame, drawn } = renderHarness();
    frame(["a", "b"], { a: [10, 0, 0], b: [20, 5, 0] });
    frame(["a"], { a: [10, 0, 0] });
    expect(drawn("b")).toBeNull();
    expect(pool.getGhostCount()).toBe(0);
  });

  it("keeps fading ghosts when the Scene empties, instead of clearing them", () => {
    const { fades, pool, frame, drawn, advance } = renderHarness();
    frame(["a", "b"], { a: [10, 0, 0], b: [20, 5, 0] });
    fades.begin(new Set(["a", "b"]), []);
    frame([]);
    expect(drawn("a")).toEqual([10, 0, 0, 1]);
    expect(pool.getGhostCount()).toBe(2);

    advance(REMOVAL_FADE_MS);
    frame([]);
    expect(pool.getGhostCount()).toBe(0);
    expect(pool.getHighWaterMark()).toBe(0);
  });

  it("writes one share per batch and skips a ghost its batch no longer owns", () => {
    let time = 0;
    const fades = new RemovalFades({ enabled: true, now: () => time });
    const pool = new NodeGpuPool(16);
    pool.reconcile(["a", "b", "c"]);
    for (const id of ["a", "b", "c"]) pool.positionData[pool.getSlot(id)! * 4 + 3] = 1;
    fades.begin(new Set(["a", "b"]), []);
    time = 50;
    fades.begin(new Set(["c"]), []);
    pool.reconcile([], fades.isFadingNode);
    time = 100;
    fades.tick();
    const uploads = pool.positionTexture.version;

    writeRemovalFadeOpacities(pool, fades);

    const opacity = (id: string) => pool.positionData[pool.getGhostSlot(id)! * 4 + 3];
    expect(opacity("a")).toBeCloseTo(0.75);
    expect(opacity("c")).toBeCloseTo(1 - 0.25 ** 2);
    // One upload for the frame (three counts `needsUpdate = true` as a version bump).
    expect(pool.positionTexture.version).toBe(uploads + 1);

    // b came back in the projection: its old batch no longer paints it.
    fades.cancelNode("b");
    pool.fadeGhost("b", 1);
    writeRemovalFadeOpacities(pool, fades);
    expect(opacity("b")).toBe(1);
  });
});
