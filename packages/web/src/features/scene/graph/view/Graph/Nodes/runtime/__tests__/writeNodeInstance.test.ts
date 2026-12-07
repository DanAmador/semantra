import { Color, Object3D, type InstancedMesh } from "three";
import { describe, expect, it } from "vitest";

import type { NodeUpdateBatch } from "../../../Coordinator/types";
import type { NodeGpuPool } from "../../NodeGpuPool";
import { writeNodeInstance, type WriteNodeInstanceParams } from "../writeNodeInstance";

const KIND_COLOR = "#0000ff";

/** What `writeNodeInstance` wrote as the node's colour, with fakes for the mesh and the pool. */
const colourWritten = (
  extra: Partial<WriteNodeInstanceParams>,
  batchColors: Map<string, string> = new Map()
): string => {
  const written = new Color();
  const mesh = {
    setMatrixAt: () => undefined,
    setColorAt: (_slot: number, color: Color) => written.copy(color),
  } as unknown as InstancedMesh;
  const pool = {
    gpuSlotToSimulationIndex: [0],
    positionData: new Float32Array(4),
    emissiveData: new Float32Array(4),
  } as unknown as NodeGpuPool;
  const batch = {
    colors: batchColors,
    scales: new Map(),
    opacities: new Map(),
    emissives: new Map(),
  } as unknown as NodeUpdateBatch;
  writeNodeInstance({
    node: { id: "n", type: "code" } as never,
    nodeId: "n",
    gpuSlot: 0,
    pool,
    mesh,
    batch,
    style: { opacity: 1, emissive: 0, sizeMultiplier: 1, labelScale: 0, state: "default" } as never,
    positionReader: { read: () => null },
    needsMatrixUpdate: false,
    needsColorUpdate: true,
    getNodeTypeColor: () => KIND_COLOR,
    tempObject: new Object3D(),
    tempColor: new Color(),
    ...extra,
  });
  return `#${written.getHexString()}`;
};

describe("writeNodeInstance colour", () => {
  it("draws a node in its kind colour when no Group colours it", () => {
    expect(colourWritten({})).toBe(KIND_COLOR);
    expect(colourWritten({ groupNodeColors: new Map([["other", "#ff0000"]]) })).toBe(KIND_COLOR);
  });

  it("draws a node in its Group's colour over its kind colour", () => {
    expect(colourWritten({ groupNodeColors: new Map([["n", "#ff0000"]]) })).toBe("#ff0000");
  });

  it("lets a batch colour win over both", () => {
    expect(colourWritten({ groupNodeColors: new Map([["n", "#ff0000"]]) }, new Map([["n", "#00ff00"]]))).toBe("#00ff00");
  });
});
