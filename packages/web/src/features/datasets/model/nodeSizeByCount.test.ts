import { readFileSync } from "node:fs";

import { Color, Matrix4, Object3D, type InstancedMesh } from "three";
import { beforeEach, describe, expect, it } from "vitest";

import { importGraphFile } from "./importGraph";
import { GRAPHIFY_SAMPLE, importSampleGraph, MAP_OF_MATH_SAMPLE, type SampleGraph } from "./sampleGraphs";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useImportedDatasetStore } from "@/entities/query/lib/importedConnector/datasetStore";
import { NODE_SIZE_SHARE_PROPERTY } from "@/entities/query/lib/importedConnector/nodeSizes";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { createSimulationBufferLayout } from "@/features/scene/graph/simulation/buffers/simulationBuffers";
import { collideRadiusOf } from "@/features/scene/graph/simulation/worker/workerRegistry";
import { buildNodePropertyTriples } from "@/features/scene/panels/modules/NodeDetails/nodePropertyTriples";
import type { NodeUpdateBatch } from "@/features/scene/graph/view/Graph/Coordinator/types";
import { getNodePickRadius } from "@/features/scene/graph/view/Graph/Nodes/instancedNodeRaycast";
import type { NodeGpuPool } from "@/features/scene/graph/view/Graph/Nodes/NodeGpuPool";
import { NODE_GEOMETRY_RADIUS } from "@/features/scene/graph/view/Graph/Nodes/nodeConstants";
import { computeDegreeScale, COUNT_SCALE_MAX, COUNT_SCALE_MIN } from "@/features/scene/graph/view/Graph/Nodes/runtime/computeDegreeScale";
import { writeNodeInstance } from "@/features/scene/graph/view/Graph/Nodes/runtime/writeNodeInstance";
import { queryClient } from "@/shared/api/queryClient";

/**
 * #276: the Map of math draws an area by its theorems (sub-areas included), every other Dataset by
 * its links. Both bundled samples are imported as they ship, and the size read is the one
 * `writeNodeInstance` puts on the mesh.
 */

const fileText = (sample: SampleGraph): string =>
  readFileSync(new URL(`../../../../public/${sample.assetPath}`, import.meta.url), "utf8");

const importSample = (sample: SampleGraph) =>
  importSampleGraph(sample, (async () => new Response(fileText(sample))) as unknown as typeof fetch);

const nodes = (): BrainNodeAttributes[] => {
  const all: BrainNodeAttributes[] = [];
  useGraphStore.getState().brain.graph.forEachNode((id, attrs) => all.push({ ...(attrs as BrainNodeAttributes), id }));
  return all;
};

const drawnScale = (node: BrainNodeAttributes, edgeCount: number, salience = 0): number => {
  const matrix = new Matrix4();
  writeNodeInstance({
    node: { ...node, edgeCount, salience } as never,
    nodeId: node.id,
    gpuSlot: 0,
    pool: { gpuSlotToSimulationIndex: [0], positionData: new Float32Array(4), emissiveData: new Float32Array(4) } as unknown as NodeGpuPool,
    mesh: { setMatrixAt: (_slot: number, written: Matrix4) => matrix.copy(written) } as unknown as InstancedMesh,
    batch: { colors: new Map(), scales: new Map(), opacities: new Map(), emissives: new Map() } as unknown as NodeUpdateBatch,
    style: { opacity: 1, emissive: 0, sizeMultiplier: 1, labelScale: 0, state: "default" } as never,
    positionReader: { read: () => null },
    needsMatrixUpdate: true,
    needsColorUpdate: false,
    getNodeTypeColor: () => "#000000",
    tempObject: new Object3D(),
    tempColor: new Color(),
  });
  return matrix.elements[0]!;
};

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
  useGraphStore.getState().resetScene();
  useImportedDatasetStore.getState().clear();
  queryClient.clear();
});

describe("node size by theorem count (#276)", () => {
  const area = (label: string) => nodes().find((node) => node.type === "Area" && node.label === label)!;

  it("draws the Map of math's areas by their theorems, sub-areas included, whatever they link to", async () => {
    await importSample(MAP_OF_MATH_SAMPLE);
    const scale = (label: string, links = 1) => drawnScale(area(label), links);

    // Leaf areas: the more theorems, the bigger (27,605 > 10,375 > 520 > none).
    expect(scale("Category theory")).toBeGreaterThan(scale("Rings"));
    expect(scale("Rings")).toBeGreaterThan(scale("Definitions in probability theory"));
    expect(scale("Definitions in probability theory")).toBeGreaterThan(scale("Complexity"));
    expect(scale("Complexity")).toBeCloseTo(COUNT_SCALE_MIN, 5);

    // A parent area holds no theorems itself: it counts its sub-areas', and Algebra is the largest.
    expect(area("General algebra").properties?.theorems).toBe(0);
    expect(scale("General algebra")).toBeCloseTo(COUNT_SCALE_MAX, 5);
    expect(scale("Analysis")).toBeGreaterThan(scale("Measures and integral calculus"));

    // Links and salience change nothing.
    expect(drawnScale(area("Rings"), 500, 1)).toBeCloseTo(scale("Rings"), 5);
    // The click target follows the dot.
    expect(getNodePickRadius({ ...area("Category theory"), edgeCount: 1 })).toBeGreaterThan(getNodePickRadius({ ...area("Rings"), edgeCount: 1 }));

    // The stamp is the app's own: not a row in the inspector.
    const rings = area("Rings");
    const rows = buildNodePropertyTriples(rings.id, rings as unknown as Record<string, unknown>, "Area", { classes: {}, datatypeProperties: {} });
    expect(rows.some((row) => row.id.endsWith(`|${NODE_SIZE_SHARE_PROPERTY}`))).toBe(false);
  });

  it("tells the layout's collision each area's size, so a big area keeps its neighbours clear", async () => {
    await importSample(MAP_OF_MATH_SAMPLE);
    const biggest = area("General algebra");
    const famous = nodes().find((node) => node.type !== "Area")!;
    const layout = createSimulationBufferLayout({ nodes: [biggest, famous] as never, links: [], generation: 1, dimensionality: 2 });
    const counted = (node: BrainNodeAttributes) => layout.nodeMeta[layout.nodeIndexById.get(node.id)! * 4 + 3]!;
    expect(counted(biggest)).toBeCloseTo(COUNT_SCALE_MAX, 5);
    expect(counted(famous)).toBe(0);

    // The flat tree's collide: more room than the dot's radius, and unchanged for a node sized by links.
    const collide = { radiusBase: 9, dotFloor: 1.6 };
    expect(collideRadiusOf(collide, 1, 20, counted(biggest))).toBeGreaterThan(NODE_GEOMETRY_RADIUS * COUNT_SCALE_MAX);
    expect(collideRadiusOf(collide, 1, 20, counted(famous))).toBe(collideRadiusOf(collide, 1, 20));
  });

  it("keeps the Map of math's famous theorems and concepts sized by links", async () => {
    await importSample(MAP_OF_MATH_SAMPLE);
    const famous = nodes().filter((node) => node.type !== "Area");
    expect(famous).toHaveLength(365);
    for (const node of famous) expect(drawnScale(node, 7)).toBeCloseTo(computeDegreeScale(7), 5);
  });

  it("keeps sizing every other Dataset by links, the Graphify sample and a file with its own theorem counts alike", async () => {
    await importSample(GRAPHIFY_SAMPLE);
    const file = {
      nodes: [{ id: "a", label: "A", theorems: 9000 }, { id: "b", label: "B", theorems: 1 }],
      links: [{ source: "b", target: "a", relation: "part of" }],
    };
    await importGraphFile({ name: "counts.json", text: JSON.stringify(file), datasetName: "Counts" });

    const all = nodes();
    expect(all.some((node) => node.label === "A")).toBe(true);
    expect(all.length).toBeGreaterThan(300);
    expect(all.filter((node) => node.properties?.[NODE_SIZE_SHARE_PROPERTY] !== undefined)).toEqual([]);
    for (const node of all) {
      for (const links of [1, 12]) expect(drawnScale(node, links)).toBeCloseTo(computeDegreeScale(links), 5);
    }
  });
});
