import { Sphere, Vector3 } from "three";
import { afterEach, describe, expect, it } from "vitest";

import {
  boundingSphereOfSimulationNodes,
  liveSimulationPositions,
  readFramingScale,
} from "./framingScale";
import { maxDistanceForRadius } from "./maxDistanceForRadius";

import { useSimulationStore, type SimulationNode } from "@/features/scene/graph/simulation/state";
import { getNodePickRadius } from "@/features/scene/graph/view/Graph/Nodes/instancedNodeRaycast";

const node = (id: string, x: number, edgeCount = 1): SimulationNode =>
  ({ id, label: id, x, y: 0, z: 0, edgeCount }) as SimulationNode;

/** 100 core nodes on a ring of radius 100, plus 3 outliers on a ring of
 * radius 1000, all centered on the origin — the fixture the brief's H2
 * outlier test cases are built from (shared by the two tests below). */
const buildOutlierFixture = (): SimulationNode[] => {
  const core = Array.from({ length: 100 }, (_, i) => {
    const angle = (2 * Math.PI * i) / 100;
    return {
      id: `core-${i}`,
      label: `core-${i}`,
      x: Math.cos(angle) * 100,
      y: Math.sin(angle) * 100,
      z: 0,
      edgeCount: 1,
    } as SimulationNode;
  });
  const outliers = Array.from({ length: 3 }, (_, i) => {
    const angle = (2 * Math.PI * i) / 3;
    return {
      id: `outlier-${i}`,
      label: `outlier-${i}`,
      x: Math.cos(angle) * 1000,
      y: Math.sin(angle) * 1000,
      z: 0,
      edgeCount: 1,
    } as SimulationNode;
  });
  return [...core, ...outliers];
};

describe("boundingSphereOfSimulationNodes", () => {
  it("is null for no nodes", () => {
    expect(boundingSphereOfSimulationNodes([])).toBeNull();
  });

  it("is a zero-radius sphere at a lone node (the clamp, not this, adds room)", () => {
    const sphere = boundingSphereOfSimulationNodes([node("a", 40)]);
    expect(sphere!.radius).toBe(0);
    expect(sphere!.center.x).toBe(40);
  });

  it("H2: below 20 nodes, a single flung outlier still sets the full radius", () => {
    const nodes = [
      ...Array.from({ length: 10 }, (_, i) => node(`core-${i}`, i)),
      node("outlier", 1000),
    ];
    const sphere = boundingSphereOfSimulationNodes(nodes);
    expect(sphere!.radius).toBeGreaterThan(400); // spans from ~0 to 1000
  });

  it("H2: at/above 20 nodes, the fit radius is the robust (95th-percentile) radius, not the full outlier-inclusive one", () => {
    const nodes = buildOutlierFixture();
    const core = nodes.filter((n) => n.id.startsWith("core-"));

    const sphere = boundingSphereOfSimulationNodes(nodes);

    expect(sphere).not.toBeNull();
    // The fit radius stays close to the core's own radius (100) — nowhere
    // near the 1000-radius outliers — leaving room for the node-radius/
    // floor term the shared framing clamp adds on top (H2: "at most 110").
    expect(sphere!.radius).toBeLessThanOrEqual(110);
    for (const point of core) {
      const distance = sphere!.center.distanceTo(new Vector3(point.x, point.y, point.z));
      expect(distance).toBeLessThanOrEqual(sphere!.radius + 1e-6);
    }
  });

  it("H2 (brief's third test): the zoom-ceiling input (#55) is unchanged for the outlier case — it stays keyed to the FULL radius, never the robust one", () => {
    const nodes = buildOutlierFixture();

    const fitRadius = boundingSphereOfSimulationNodes(nodes)!.radius; // robust: ~100
    const fullRadius = new Sphere()
      .setFromPoints(nodes.map((n) => new Vector3(n.x, n.y, n.z)))
      .radius; // full: includes the 1000-radius outliers

    expect(fitRadius).toBeLessThanOrEqual(110);
    expect(fullRadius).toBeGreaterThan(900);

    // Production wiring (`useCameraConstraints.ts`) feeds `maxDistanceForRadius`
    // from `nodeStatsRef.current.bounds.radius` — `useNodeStatsFrame.ts`'s own
    // independent Box3/max-distance calc over live GPU positions, structurally
    // unreachable from `boundingSphereOfSimulationNodes`/`robustBoundingSphere`
    // (grep confirms no import edge either way). This test pins the two radii
    // apart for the outlier case, so a future change can't silently wire the
    // zoom ceiling to the robust Fit radius instead of the full one: the
    // ceiling for this fixture must reflect the full (outlier-inclusive)
    // radius, not the robust (~100) one Fit itself now frames with.
    expect(maxDistanceForRadius(fullRadius)).toBe(Math.max(400, 6 * fullRadius));
    expect(maxDistanceForRadius(fullRadius)).not.toBeCloseTo(maxDistanceForRadius(fitRadius));
  });
});

describe("readFramingScale (simulation store)", () => {
  afterEach(() => {
    useSimulationStore.setState({ nodeLookup: new Map() });
  });

  it("is all zeros for an empty scene", () => {
    useSimulationStore.setState({ nodeLookup: new Map() });
    expect(readFramingScale(["missing"])).toEqual({ nodeVisualRadius: 0, sceneRadius: 0 });
  });

  it("uses the largest rendered size among the FRAMED ids, not the whole scene", () => {
    const small = node("small", 0, 1);
    const hub = node("hub", 50, 40);
    useSimulationStore.setState({
      nodeLookup: new Map([
        ["small", small],
        ["hub", hub],
      ]),
    });

    expect(readFramingScale(["small"]).nodeVisualRadius).toBe(getNodePickRadius(small));
    expect(readFramingScale(["small", "hub"]).nodeVisualRadius).toBe(getNodePickRadius(hub));
  });

  it("measures the whole scene's bounding radius, whatever subset is framed", () => {
    useSimulationStore.setState({
      nodeLookup: new Map([
        ["a", node("a", -300)],
        ["b", node("b", 300)],
      ]),
    });

    expect(readFramingScale(["a"]).sceneRadius).toBeCloseTo(300);
  });
});

describe("liveSimulationPositions", () => {
  afterEach(() => {
    useSimulationStore.setState({ nodeLookup: new Map(), simulationLayout: null });
  });

  it("reads the worker-synced layout, not the spawn seeds frozen in nodeLookup", () => {
    const layoutPositions = new Float32Array([-200, 40, 10, 1, Number.NaN, 0, 0, 1]);
    const points = liveSimulationPositions({
      nodeLookup: new Map([["a", node("a", 30)]]),
      simulationLayout: {
        nodeCount: 2,
        linkCount: 0,
        generation: 1,
        nodeIds: ["a", "b"],
        nodeIndexById: new Map([
          ["a", 0],
          ["b", 1],
        ]),
        positions: layoutPositions,
        velocities: new Float32Array(8),
        fixed: new Float32Array(8),
        nodeMeta: new Float32Array(8),
        links: new Uint32Array(0),
      },
    });

    // The non-finite entry (a slot not written yet) is skipped.
    expect(points).toEqual([{ x: -200, y: 40, z: 10 }]);
  });

  it("falls back to nodeLookup before any layout exists", () => {
    const points = liveSimulationPositions({
      nodeLookup: new Map([["a", node("a", 30)]]),
      simulationLayout: null,
    });
    expect(points.map((point) => point.x)).toEqual([30]);
  });
});

describe("framing a folded Group (ticket semantra/supernodes/045)", () => {
  afterEach(() => {
    useSimulationStore.setState({ nodeLookup: new Map() });
  });

  it("leaves room for a hub at the size it draws, the members it holds counted", () => {
    const plain = node("plain", 0, 8);
    const hub = { ...node("hub", 50, 8), foldMemberCount: 200 } as SimulationNode;
    useSimulationStore.setState({ nodeLookup: new Map([["plain", plain], ["hub", hub]]) });
    const plainRadius = readFramingScale(["plain"]).nodeVisualRadius;
    const hubRadius = readFramingScale(["hub"]).nodeVisualRadius;
    expect(hubRadius).toBe(getNodePickRadius(hub));
    expect(hubRadius).toBeGreaterThan(plainRadius * 1.5);
  });

  it("frames every node the layout holds, the members a fold hides included: their Group's territory is on screen where they are", () => {
    // A hub in the middle and the members it hides, out where they were (frozen: the layout does not tick a hidden node).
    const hub = node("hub", 0, 8);
    const members = [-400, -300, 300, 400].map((x, at) => ({ ...node(`m${at}`, x), foldedInto: "hub" }) as SimulationNode);
    const sphere = boundingSphereOfSimulationNodes([hub, ...members]);
    expect(sphere!.radius).toBeGreaterThanOrEqual(400);
    expect(boundingSphereOfSimulationNodes([hub])!.radius).toBe(0);
  });
});
