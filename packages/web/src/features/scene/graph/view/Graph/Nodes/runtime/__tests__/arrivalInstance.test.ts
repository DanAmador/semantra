import { Color, Matrix4, Object3D, Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";

import type { NodeUpdateBatch } from "../../../Coordinator/types";
import { NodeGpuPool } from "../../NodeGpuPool";
import { applyNodeGeometryUpdates, type NodeGeometryFrameState } from "../applyNodeGeometryUpdates";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain";
import {
  ARRIVAL_FADE_ONLY_MS,
  ARRIVAL_MS,
  ArrivalSprings,
  arrivalGlide,
  arrivalOpacity,
} from "@/features/scene/graph/view/Graph/projection/arrivalSprings";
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
 * The render side of an arrival, minus R3F: the real pool and `applyNodeGeometryUpdates` over a
 * stub mesh that keeps each slot's matrix, the simulation's positions set by hand. The layout
 * holds still between frames (one position sequence), so only the arrival can ask for a redraw.
 */
const renderHarness = (options: ConstructorParameters<typeof ArrivalSprings>[0] = {}) => {
  let time = 10_000;
  const arrivals = new ArrivalSprings({ enabled: true, now: () => time, ...options });
  const pool = new NodeGpuPool(16);
  const matrices = new Map<number, Matrix4>();
  const mesh = {
    count: 0,
    setMatrixAt: vi.fn((slot: number, matrix: Matrix4) => matrices.set(slot, matrix.clone())),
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
  const spots: Record<string, [number, number, number]> = {};
  const nodeIds: string[] = [];

  const frame = () => {
    arrivals.tick();
    const positions = new Float32Array(nodeIds.length * 4);
    nodeIds.forEach((id, index) => positions.set([...spots[id]!, 0], index * 4));
    applyNodeGeometryUpdates({
      mesh: mesh as never,
      pool,
      nodes: nodeIds.map((id) => ({ id }) as NodeObject<BrainNodeAttributes>),
      batch: emptyBatch(),
      getNodeStyle: () => STYLE,
      getNodeTypeColor: () => "#000000",
      simulationLayout: {
        generation: nodeIds.length,
        nodeIds: [...nodeIds],
        nodeIndexById: new Map(nodeIds.map((id, index) => [id, index])),
        positions,
      },
      latestRenderPositions: positions,
      latestRenderSequence: nodeIds.length,
      nodeStride: 4,
      state,
      tempObject: new Object3D(),
      tempColor: new Color(),
      arrivals,
    });
  };

  const scaleOf = (id: string) => new Vector3().setFromMatrixScale(matrices.get(pool.getSlot(id)!)!).x;
  const at = (id: string) => {
    const offset = pool.getSlot(id)! * 4;
    return [...pool.positionData.subarray(offset, offset + 4)];
  };

  return {
    arrivals,
    pool,
    add: (id: string, spot: [number, number, number]) => {
      nodeIds.push(id);
      spots[id] = spot;
    },
    frame,
    after: (ms: number) => {
      time += ms;
      frame();
    },
    scaleOf,
    at,
  };
};

describe("an arriving node, drawn", () => {
  it("grows from nothing, fades in, and reaches its own size and opacity", () => {
    const harness = renderHarness();
    harness.add("a", [10, 0, 0]);
    harness.arrivals.begin(["a"]);
    harness.frame();
    expect(harness.scaleOf("a")).toBeLessThan(0.01);
    expect(harness.at("a")[3]).toBe(0);

    harness.after(ARRIVAL_MS / 4);
    expect(harness.at("a")[3]).toBeCloseTo(arrivalOpacity(ARRIVAL_MS / 4), 5);

    harness.after(ARRIVAL_MS);
    expect(harness.arrivals.hasArrivals()).toBe(false);
    harness.after(1);
    expect(harness.at("a")[3]).toBe(1);
  });

  it("keeps redrawing while it arrives though the layout holds still", () => {
    const harness = renderHarness();
    harness.add("a", [0, 0, 0]);
    harness.arrivals.begin(["a"]);
    harness.frame();
    const early = harness.scaleOf("a");
    harness.after(ARRIVAL_MS / 2);
    expect(harness.scaleOf("a")).toBeGreaterThan(early);
  });

  it("glides out of its anchor toward its own place, and edges read the glided spot", () => {
    const harness = renderHarness();
    harness.add("hub", [0, 0, 0]);
    harness.frame();
    harness.add("leaf", [100, 0, 0]);
    harness.arrivals.begin(["leaf"], () => "hub");
    harness.after(1);
    expect(harness.at("leaf")[0]).toBeLessThan(5);

    harness.after(ARRIVAL_MS / 3);
    const share = arrivalGlide(harness.arrivals.elapsedMs("leaf"));
    expect(harness.at("leaf")[0]).toBeCloseTo(100 * share, 3);

    harness.after(ARRIVAL_MS);
    harness.after(1);
    expect(harness.at("leaf")[0]).toBe(100);
  });

  it("with no anchor on screen, grows where it is", () => {
    const harness = renderHarness();
    harness.add("leaf", [40, 5, 0]);
    harness.arrivals.begin(["leaf"], () => "missing");
    harness.after(1);
    expect(harness.at("leaf").slice(0, 3)).toEqual([40, 5, 0]);
  });

  it("a fade-only arrival keeps its size and only fades", () => {
    const harness = renderHarness({ motionReduced: () => true });
    harness.add("a", [0, 0, 0]);
    harness.arrivals.begin(["a"], () => "hub");
    harness.after(ARRIVAL_FADE_ONLY_MS / 2);
    expect(harness.scaleOf("a")).toBeGreaterThan(0.5);
    expect(harness.at("a")[3]).toBeCloseTo(arrivalOpacity(ARRIVAL_FADE_ONLY_MS / 2, ARRIVAL_FADE_ONLY_MS), 5);
  });
});
