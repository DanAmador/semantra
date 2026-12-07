import { describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { BUILT_IN_PRESETS, resolvePresetForceSpecs } from "@/features/scene/graph/simulation/domain/presets";
import { sceneHierarchyConfig } from "@/features/scene/graph/simulation/lib/hierarchy/arrangeLayout";
import {
  buildTreeFrameLayout,
  getTreeLayoutMetaFromSpecs,
} from "@/features/scene/graph/simulation/lib/hierarchy/treeFrameLayout";
import { placedTargets } from "@/features/scene/graph/simulation/lib/placedLayout";
import {
  BLOOM_SEED_RADIUS_FRACTION,
  initializeSimulationNodePositions,
} from "@/features/scene/graph/simulation/state/lifecycleActions";
import type {
  SimulationLink,
  SimulationNode,
} from "@/features/scene/graph/simulation/state/simulationStore";
import type { ProjectionFrame } from "@/shared/types/simulation";

describe("initializeSimulationNodePositions", () => {
  it("seeds new cluster-mode nodes into distributed positions", () => {
    const nodes: SimulationNode[] = [
      { id: "node-a", label: "Node A", type: "Person" },
      { id: "node-b", label: "Node B", type: "Person" },
      { id: "node-c", label: "Node C", type: "Person" },
    ];

    initializeSimulationNodePositions({
      nodes,
      previousKinematicsByNodeId: new Map(),
      layoutMode: "cluster",
      forceSpecs: [
        {
          type: "meta/cluster",
          params: {
            radius: 900,
            spreadRadius: 220,
            shellSpacing: 50,
            jitterStrength: 0.35,
          },
        },
      ],
    });

    const positions = nodes.map((node) => ({
      x: node.x,
      y: node.y,
      z: node.z,
    }));

    expect(positions[0]).toBeDefined();
    expect(positions[1]).toBeDefined();
    expect(positions[0]).not.toEqual(positions[1]);
    expect(Math.hypot(nodes[0].x ?? 0, nodes[0].y ?? 0, nodes[0].z ?? 0)).toBeGreaterThan(400);
  });

  it("preserves previous kinematics for nodes already seen by the simulation", () => {
    const nodes: SimulationNode[] = [
      { id: "node-a", label: "Node A", type: "Person" },
      { id: "node-b", label: "Node B", type: "Person" },
    ];

    initializeSimulationNodePositions({
      nodes,
      previousKinematicsByNodeId: new Map([
        [
          "node-a",
          {
            x: 10,
            y: 20,
            z: 30,
            vx: 1,
            vy: 2,
            vz: 3,
          },
        ],
      ]),
      layoutMode: "cluster",
      forceSpecs: [
        {
          type: "meta/cluster",
          params: {
            radius: 900,
            spreadRadius: 220,
            shellSpacing: 50,
            jitterStrength: 0.35,
          },
        },
      ],
    });

    expect(nodes[0]).toMatchObject({
      x: 10,
      y: 20,
      z: 30,
      vx: 1,
      vy: 2,
      vz: 3,
    });
    expect(nodes[1].x).toBeDefined();
    expect(nodes[1].y).toBeDefined();
    expect(nodes[1].z).toBeDefined();
  });
});

describe("seed precedence (PX2)", () => {
  it("live previous kinematics win over stale node-attribute positions", () => {
    const nodes = [
      { id: "a", x: 5, y: 6, z: 7 },
    ] as unknown as SimulationNode[];
    const previous = new Map([["a", { x: 100, y: 110, z: 120 }]]);
    initializeSimulationNodePositions({
      nodes,
      previousKinematicsByNodeId: previous,
      layoutMode: "force",
      forceSpecs: [],
    });
    expect(nodes[0]!.x).toBe(100);
    expect(nodes[0]!.y).toBe(110);
    expect(nodes[0]!.z).toBe(120);
  });

  it("nodes absent from previous kinematics keep their own coordinates", () => {
    const nodes = [
      { id: "b", x: 7, y: 8, z: 9 },
    ] as unknown as SimulationNode[];
    initializeSimulationNodePositions({
      nodes,
      previousKinematicsByNodeId: new Map(),
      layoutMode: "force",
      forceSpecs: [],
    });
    expect(nodes[0]!.x).toBe(7);
    expect(nodes[0]!.y).toBe(8);
    expect(nodes[0]!.z).toBe(9);
  });
});

describe("deterministic seeding (PX6)", () => {
  const freshNodes = () =>
    [{ id: "n1" }, { id: "n2" }, { id: "n3" }] as unknown as SimulationNode[];

  it("seeding the same node set twice is bit-identical", () => {
    const a = freshNodes();
    const b = freshNodes();
    for (const nodes of [a, b]) {
      initializeSimulationNodePositions({
        nodes,
        previousKinematicsByNodeId: new Map(),
        layoutMode: "force",
        forceSpecs: [],
      });
    }
    for (let i = 0; i < a.length; i += 1) {
      expect(a[i]!.x).toBe(b[i]!.x);
      expect(a[i]!.y).toBe(b[i]!.y);
      expect(a[i]!.z).toBe(b[i]!.z);
      expect(a[i]!.vx).toBe(b[i]!.vx);
    }
  });

  it("different node ids seed at different positions", () => {
    const nodes = freshNodes();
    initializeSimulationNodePositions({
      nodes,
      previousKinematicsByNodeId: new Map(),
      layoutMode: "force",
      forceSpecs: [],
    });
    expect(nodes[0]!.x).not.toBe(nodes[1]!.x);
  });
});

describe("expansion bloom seeding", () => {
  const LINK_SPECS = [{ type: "d3/link", params: { strength: 0.75, distance: 260 } }];
  const PARENT = { x: 10, y: 20, z: 30 };

  const expansion = (
    count: number,
    projection: { dimensionality?: 2 | 3; projectionFrame?: ProjectionFrame | null } = {}
  ) => {
    const nodes = [
      { id: "parent", label: "Parent" },
      ...Array.from({ length: count }, (_, i) => ({ id: `child-${i}`, label: `Child ${i}` })),
    ] as SimulationNode[];
    const links = nodes.slice(1).map((child) => ({
      id: `e-${String(child.id)}`,
      source: "parent",
      target: String(child.id),
    })) as unknown as SimulationLink[];
    initializeSimulationNodePositions({
      nodes,
      links,
      previousKinematicsByNodeId: new Map([["parent", PARENT]]),
      layoutMode: "force",
      forceSpecs: LINK_SPECS,
      ...projection,
    });
    return nodes.slice(1).map((node) => ({
      x: (node.x ?? 0) - PARENT.x,
      y: (node.y ?? 0) - PARENT.y,
      z: (node.z ?? 0) - PARENT.z,
    }));
  };

  it("seeds a parent's new children on a balanced shell around it, not piled on it", () => {
    const offsets = expansion(24);
    const radius = BLOOM_SEED_RADIUS_FRACTION * 260;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (const offset of offsets) {
      const distance = Math.hypot(offset.x, offset.y, offset.z);
      expect(distance).toBeCloseTo(radius, 5);
      sx += offset.x / distance;
      sy += offset.y / distance;
      sz += offset.z / distance;
    }
    // Directions cancel out: no side is favoured, so the springs push the
    // children out evenly instead of shoving the parent one way.
    expect(Math.hypot(sx, sy, sz) / offsets.length).toBeLessThan(0.05);
  });

  it("seeds the same expansion identically every time", () => {
    expect(expansion(9)).toEqual(expansion(9));
  });

  it("a new node joining several known nodes still spawns at their centroid", () => {
    const nodes = [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
      { id: "bridge", label: "Bridge" },
    ] as SimulationNode[];
    const links = [
      { id: "e1", source: "a", target: "bridge" },
      { id: "e2", source: "b", target: "bridge" },
    ] as unknown as SimulationLink[];
    initializeSimulationNodePositions({
      nodes,
      links,
      previousKinematicsByNodeId: new Map([
        ["a", { x: -100, y: 0, z: 0 }],
        ["b", { x: 100, y: 0, z: 0 }],
      ]),
      layoutMode: "force",
      forceSpecs: LINK_SPECS,
    });
    const bridge = nodes[2]!;
    expect(Math.hypot(bridge.x ?? 0, bridge.y ?? 0, bridge.z ?? 0)).toBeLessThanOrEqual(30);
  });

  describe("in 2D mode (a projection frame is active)", () => {
    const radius = BLOOM_SEED_RADIUS_FRACTION * 260;
    const FRAMES: Array<[string, ProjectionFrame | null, [number, number, number]]> = [
      ["no frame (XY plane)", null, [0, 0, 1]],
      ["flat frame (XY plane)", { quaternion: [0, 0, 0, 1], origin: { x: 0, y: 0, z: 0 } }, [0, 0, 1]],
      // Rotated 90° about y: the plane is YZ and its normal is +x, the case a
      // ring laid in XY would flatten into a line.
      [
        "side-on frame (YZ plane)",
        { quaternion: [0, Math.SQRT1_2, 0, Math.SQRT1_2], origin: { x: 0, y: 0, z: 0 } },
        [1, 0, 0],
      ],
    ];

    for (const [label, frame, normal] of FRAMES) {
      for (const count of [1, 70, 200]) {
        it(`${label}: ${count === 1 ? "a lone child sits" : `${count} children all sit`} a full shell radius from the parent, in the plane`, () => {
          const offsets = expansion(count, { dimensionality: 2, projectionFrame: frame });
          let closest = Number.POSITIVE_INFINITY;
          for (const offset of offsets) {
            const along = offset.x * normal[0] + offset.y * normal[1] + offset.z * normal[2];
            // Nothing sticks out of the plane for the flattening pass to squash.
            expect(Math.abs(along)).toBeLessThan(1e-6);
            closest = Math.min(closest, Math.hypot(offset.x, offset.y, offset.z));
          }
          // Orthogonal flattening leaves every child where it is: no child is
          // pulled in toward the parent (the 3D-sphere seed put the pole
          // children 15 units away for 70 children and 9 for 200).
          expect(closest).toBeGreaterThan(radius * 0.99);
        });
      }
    }
  });
});

describe("Tree mode seeding", () => {
  const treeNodes = () =>
    [
      { id: "file", label: "a.ts", properties: { source_file: "src/a.ts" } },
      { id: "klass", label: "A", properties: { source_file: "src/a.ts" } },
      { id: "method", label: "run", properties: { source_file: "src/a.ts" } },
      { id: "other", label: "b.ts", properties: { source_file: "src/lib/b.ts" } },
    ] as SimulationNode[];
  const treeLinks = [
    { id: "l1", source: "file", target: "klass", type: "contains" },
    { id: "l2", source: "klass", target: "method", type: "method" },
    { id: "l3", source: "method", target: "other", type: "calls" },
  ] as unknown as SimulationLink[];
  const specs = resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "tree")!, null, 3);
  // With nothing arranging, the tree the forces pull toward (#119): the same config, not Graphify's.
  const targets = buildTreeFrameLayout({
    nodes: treeNodes(),
    links: treeLinks,
    meta: getTreeLayoutMetaFromSpecs(specs),
    config: sceneHierarchyConfig(),
  }).layout.targets;
  const positionOf = (node: SimulationNode) => ({ x: node.x, y: node.y, z: node.z });

  it("seeds every new node at its tree target, so the tree starts settled", () => {
    const nodes = treeNodes();
    initializeSimulationNodePositions({
      nodes,
      links: treeLinks,
      previousKinematicsByNodeId: new Map(),
      layoutMode: "tree",
      forceSpecs: specs,
    });
    for (const node of nodes) expect(positionOf(node), String(node.id)).toEqual(targets.get(String(node.id)));
  });

  it("keeps known nodes where they are, and seeds a new one at its target rather than beside its neighbour", () => {
    const nodes = treeNodes();
    initializeSimulationNodePositions({
      nodes,
      links: treeLinks,
      previousKinematicsByNodeId: new Map([
        ["file", { x: 5, y: 6, z: 7 }],
        ["method", { x: -5, y: -6, z: -7 }],
        ["other", { x: 1, y: 2, z: 3 }],
      ]),
      layoutMode: "tree",
      forceSpecs: specs,
    });
    expect(positionOf(nodes[0])).toEqual({ x: 5, y: 6, z: 7 });
    expect(positionOf(nodes[1])).toEqual(targets.get("klass"));
  });
});

/** Real places come from the Dataset graph (`datasetPlaces.ts`): hold the nodes in the brain. */
const holdInBrain = (nodes: readonly SimulationNode[]) => {
  const brain = createGraphologyBrain();
  for (const node of nodes) {
    brain.mutate.addNode(String(node.id), {
      id: String(node.id),
      label: String(node.label ?? node.id),
      active: true,
      properties: (node as { properties?: Record<string, unknown> }).properties ?? {},
    });
  }
  useGraphStore.setState({ brain });
};

describe("Real places seeding", () => {
  it("seeds every new node at its own place, so the layout starts in shape", () => {
    const placed = () =>
      [
        { id: "base", label: "Base", properties: { position: [0, 0, 0] } },
        { id: "top", label: "Top", properties: { position: [0, 0.2, 0] } },
        { id: "side", label: "Side", properties: { position: [0.1, 0.1, 0] } },
      ] as SimulationNode[];
    const nodes = placed();
    holdInBrain(nodes);
    initializeSimulationNodePositions({
      nodes,
      links: [],
      previousKinematicsByNodeId: new Map([["side", { x: 9, y: 9, z: 9 }]]),
      layoutMode: "placed",
      forceSpecs: resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "placed")!, null, 3),
    });
    const targets = placedTargets(placed(), { links: [] });
    expect({ x: nodes[0]!.x, y: nodes[0]!.y, z: nodes[0]!.z }).toEqual(targets.get("base"));
    expect({ x: nodes[1]!.x, y: nodes[1]!.y, z: nodes[1]!.z }).toEqual(targets.get("top"));
    // A node the layout already knows keeps its place.
    expect({ x: nodes[2]!.x, y: nodes[2]!.y, z: nodes[2]!.z }).toEqual({ x: 9, y: 9, z: 9 });
  });
});

describe("remembered positions (#75)", () => {
  const LINK_SPECS = [{ type: "d3/link", params: { strength: 0.75, distance: 260 } }];
  const HOME = { x: 400, y: -250, z: 120 };
  const positionOf = (node: SimulationNode) => ({ x: node.x, y: node.y, z: node.z });
  const remembering =
    (entries: Record<string, { x: number; y: number; z: number }>) => (nodeId: string) =>
      entries[nodeId];

  it("a node that comes back starts where it last was, not beside its neighbour", () => {
    const nodes = [{ id: "hub" }, { id: "back" }] as SimulationNode[];
    const links = [{ id: "e", source: "hub", target: "back" }] as unknown as SimulationLink[];
    initializeSimulationNodePositions({
      nodes,
      links,
      previousKinematicsByNodeId: new Map([["hub", { x: 0, y: 0, z: 0 }]]),
      layoutMode: "force",
      forceSpecs: LINK_SPECS,
      rememberedPositionOf: remembering({ back: HOME }),
    });
    expect(positionOf(nodes[1]!)).toEqual(HOME);
    // Still a gentle start, like any seeded node.
    expect(Math.abs(nodes[1]!.vx ?? 1)).toBeLessThan(0.1);
  });

  it("live layout kinematics still win over memory", () => {
    const nodes = [{ id: "a" }] as SimulationNode[];
    initializeSimulationNodePositions({
      nodes,
      previousKinematicsByNodeId: new Map([["a", { x: 1, y: 2, z: 3 }]]),
      layoutMode: "force",
      forceSpecs: [],
      rememberedPositionOf: remembering({ a: HOME }),
    });
    expect(positionOf(nodes[0]!)).toEqual({ x: 1, y: 2, z: 3 });
  });

  it("memory beats the cluster seed", () => {
    const nodes = [
      { id: "a", label: "A", type: "Person" },
      { id: "b", label: "B", type: "Place" },
    ] as SimulationNode[];
    initializeSimulationNodePositions({
      nodes,
      previousKinematicsByNodeId: new Map(),
      layoutMode: "cluster",
      forceSpecs: [{ type: "meta/cluster", params: { radius: 900, spreadRadius: 220 } }],
      rememberedPositionOf: remembering({ a: HOME }),
    });
    expect(positionOf(nodes[0]!)).toEqual(HOME);
    expect(positionOf(nodes[1]!)).not.toEqual(HOME);
  });

  it("Tree targets win over memory, so memory never fights the tree's anchors", () => {
    const nodes = [
      { id: "file", label: "a.ts", properties: { source_file: "src/a.ts" } },
      { id: "klass", label: "A", properties: { source_file: "src/a.ts" } },
    ] as SimulationNode[];
    const links = [{ id: "l1", source: "file", target: "klass", type: "contains" }] as unknown as SimulationLink[];
    const specs = resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "tree")!, null, 3);
    const targets = buildTreeFrameLayout({
      nodes: nodes.map((node) => ({ ...node })),
      links,
      meta: getTreeLayoutMetaFromSpecs(specs),
      config: sceneHierarchyConfig(),
    }).layout.targets;
    initializeSimulationNodePositions({
      nodes,
      links,
      previousKinematicsByNodeId: new Map(),
      layoutMode: "tree",
      forceSpecs: specs,
      rememberedPositionOf: remembering({ file: HOME, klass: HOME }),
    });
    expect(positionOf(nodes[0]!)).toEqual(targets.get("file"));
    expect(positionOf(nodes[1]!)).toEqual(targets.get("klass"));
  });

  it("Real places targets win over memory; a node with no place of its own comes back where it was", () => {
    const placed = () =>
      [
        { id: "base", label: "Base", properties: { position: [0, 0, 0] } },
        { id: "top", label: "Top", properties: { position: [0, 0.2, 0] } },
        { id: "loose", label: "Loose" },
      ] as SimulationNode[];
    const nodes = placed();
    holdInBrain(nodes);
    initializeSimulationNodePositions({
      nodes,
      links: [],
      previousKinematicsByNodeId: new Map(),
      layoutMode: "placed",
      forceSpecs: resolvePresetForceSpecs(BUILT_IN_PRESETS.find((preset) => preset.id === "placed")!, null, 3),
      rememberedPositionOf: remembering({ base: HOME, loose: HOME }),
    });
    const targets = placedTargets(placed(), { links: [] });
    expect(targets.has("loose")).toBe(false);
    expect(positionOf(nodes[0]!)).toEqual(targets.get("base"));
    expect(positionOf(nodes[2]!)).toEqual(HOME);
  });

  describe("in 2D mode (a projection frame is active)", () => {
    it("comes back onto the flattening plane: the remembered depth is dropped, the in-plane spot kept", () => {
      const nodes = [{ id: "a" }] as SimulationNode[];
      initializeSimulationNodePositions({
        nodes,
        previousKinematicsByNodeId: new Map(),
        layoutMode: "force",
        forceSpecs: [],
        dimensionality: 2,
        projectionFrame: { quaternion: [0, 0, 0, 1], origin: { x: 0, y: 0, z: 0 } },
        rememberedPositionOf: remembering({ a: HOME }),
      });
      expect(nodes[0]!.x).toBeCloseTo(HOME.x, 6);
      expect(nodes[0]!.y).toBeCloseTo(HOME.y, 6);
      expect(nodes[0]!.z).toBeCloseTo(0, 6);
    });

    it("uses the frame's own plane: a side-on frame (YZ plane) drops x instead", () => {
      const nodes = [{ id: "a" }] as SimulationNode[];
      initializeSimulationNodePositions({
        nodes,
        previousKinematicsByNodeId: new Map(),
        layoutMode: "force",
        forceSpecs: [],
        dimensionality: 2,
        projectionFrame: { quaternion: [0, Math.SQRT1_2, 0, Math.SQRT1_2], origin: { x: 0, y: 0, z: 0 } },
        rememberedPositionOf: remembering({ a: HOME }),
      });
      expect(nodes[0]!.x).toBeCloseTo(0, 6);
      expect(nodes[0]!.y).toBeCloseTo(HOME.y, 6);
      expect(nodes[0]!.z).toBeCloseTo(HOME.z, 6);
    });

    it("with no frame set, flattens onto the XY plane like the bloom seeds", () => {
      const nodes = [{ id: "a" }] as SimulationNode[];
      initializeSimulationNodePositions({
        nodes,
        previousKinematicsByNodeId: new Map(),
        layoutMode: "force",
        forceSpecs: [],
        dimensionality: 2,
        rememberedPositionOf: remembering({ a: HOME }),
      });
      expect(positionOf(nodes[0]!)).toEqual({ x: HOME.x, y: HOME.y, z: 0 });
    });
  });

  it("a brand-new node whose only neighbour came back blooms around that neighbour's spot", () => {
    const nodes = [{ id: "back" }, { id: "fresh" }] as SimulationNode[];
    const links = [{ id: "e", source: "back", target: "fresh" }] as unknown as SimulationLink[];
    initializeSimulationNodePositions({
      nodes,
      links,
      previousKinematicsByNodeId: new Map(),
      layoutMode: "force",
      forceSpecs: LINK_SPECS,
      rememberedPositionOf: remembering({ back: HOME }),
    });
    const fresh = nodes[1]!;
    const distance = Math.hypot(
      (fresh.x ?? 0) - HOME.x,
      (fresh.y ?? 0) - HOME.y,
      (fresh.z ?? 0) - HOME.z,
    );
    expect(distance).toBeCloseTo(BLOOM_SEED_RADIUS_FRACTION * 260, 5);
  });

  it("nodes memory does not know seed exactly as before: bloom, neighbour centroid, random", () => {
    const scene = () => ({
      nodes: [
        { id: "parent" },
        { id: "child-1" },
        { id: "child-2" },
        { id: "a" },
        { id: "b" },
        { id: "bridge" },
        { id: "loner" },
      ] as SimulationNode[],
      links: [
        { id: "e1", source: "parent", target: "child-1" },
        { id: "e2", source: "parent", target: "child-2" },
        { id: "e3", source: "a", target: "bridge" },
        { id: "e4", source: "b", target: "bridge" },
      ] as unknown as SimulationLink[],
    });
    const previous = new Map([
      ["parent", { x: 10, y: 20, z: 30 }],
      ["a", { x: -100, y: 0, z: 0 }],
      ["b", { x: 100, y: 0, z: 0 }],
    ]);
    const withoutMemory = scene();
    initializeSimulationNodePositions({
      ...withoutMemory,
      previousKinematicsByNodeId: previous,
      layoutMode: "force",
      forceSpecs: LINK_SPECS,
    });
    const withMemory = scene();
    initializeSimulationNodePositions({
      ...withMemory,
      previousKinematicsByNodeId: previous,
      layoutMode: "force",
      forceSpecs: LINK_SPECS,
      rememberedPositionOf: remembering({ elsewhere: HOME }),
    });
    expect(withMemory.nodes).toEqual(withoutMemory.nodes);
  });
});
