import { describe, expect, it, vi } from "vitest";

import { createEmptyGraphProjection } from "@/entities/brain/lib/forceGraph";
import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import {
  handleCleared,
  handleEdgeAttributesUpdated,
  handleNodeAdded,
  handleNodeAttributesUpdated,
  handleNodeDropped,
} from "@/features/scene/graph/view/Graph/projection/graphProjectionEvents";
import type { GraphProjection } from "@/shared/types/graphData";

type TestNodeMap = Record<string, BrainNodeAttributes>;
type TestEdgeMap = Record<
  string,
  {
    attributes: BrainLinkAttributes;
    source: string;
    target: string;
  }
>;

const createProjection = (
  projection?: Partial<GraphProjection<BrainNodeAttributes, BrainLinkAttributes>>
): GraphProjection<BrainNodeAttributes, BrainLinkAttributes> => ({
  nodes: [],
  links: [],
  structureVersion: 0,
  topologyVersion: 0,
  ...projection,
});

const createGraphStub = ({
  nodes = {},
  edges = {},
}: {
  nodes?: TestNodeMap;
  edges?: TestEdgeMap;
}) => ({
  hasNode: (nodeId: string) => nodeId in nodes,
  getNodeAttributes: (nodeId: string) => nodes[nodeId],
  forEachNode: (
    visit: (nodeId: string, attributes: BrainNodeAttributes) => void
  ) => {
    Object.entries(nodes).forEach(([nodeId, attributes]) => {
      visit(nodeId, attributes);
    });
  },
  hasEdge: (edgeKey: string) => edgeKey in edges,
  getEdgeAttributes: (edgeKey: string) => edges[edgeKey]?.attributes,
  extremities: (edgeKey: string) => {
    const edge = edges[edgeKey];
    return edge ? [edge.source, edge.target] : undefined;
  },
  edges: (nodeId?: string) =>
    Object.entries(edges)
      .filter(
        ([, edge]) =>
          nodeId === undefined ||
          edge.source === nodeId ||
          edge.target === nodeId
      )
      .map(([edgeKey]) => edgeKey),
  forEachEdge: (
    visit: (
      edgeKey: string,
      attributes: BrainLinkAttributes,
      source: string,
      target: string
    ) => void
  ) => {
    Object.entries(edges).forEach(([edgeKey, edge]) => {
      visit(edgeKey, edge.attributes, edge.source, edge.target);
    });
  },
});

const createContext = ({
  projection,
  nodes,
  edges,
  brainTopologyVersion = 1,
}: {
  projection?: GraphProjection<BrainNodeAttributes, BrainLinkAttributes>;
  nodes?: TestNodeMap;
  edges?: TestEdgeMap;
  // The projection's topologyVersion is derived from brain.topologyVersion
  // (see commitStructuralProjectionChange / commitProjectionState), so tests
  // that expect the projection's counter to land on N must set the brain's
  // authoritative counter to N.
  brainTopologyVersion?: number;
} = {}) => {
  const projectionRef = {
    current: projection ?? createProjection(),
  };
  const updateProjectionState = vi.fn();
  const setGraphProjection = vi.fn();
  const brain = {
    graph: createGraphStub({ nodes, edges }),
    topologyVersion: brainTopologyVersion,
  } as unknown as GraphologyBrain;

  return {
    projectionRef,
    updateProjectionState,
    setGraphProjection,
    brain,
  };
};

describe("graph projection contract", () => {
  it("starts empty projections at structureVersion 0 and topologyVersion 0", () => {
    expect(createEmptyGraphProjection()).toEqual({
      nodes: [],
      links: [],
      structureVersion: 0,
      topologyVersion: 0,
    });
  });

  it("increments both versions when a node is added to the projection", () => {
    const context = createContext();

    handleNodeAdded(context, {
      key: "node-a",
      attributes: {
        label: "Node A",
        type: "Person",
        active: true,
      } as BrainNodeAttributes,
    });

    expect(context.projectionRef.current.nodes).toEqual([
      expect.objectContaining({ id: "node-a", label: "Node A" }),
    ]);
    expect(context.projectionRef.current.structureVersion).toBe(1);
    expect(context.projectionRef.current.topologyVersion).toBe(1);
    expect(context.updateProjectionState).toHaveBeenCalledTimes(1);
  });

  it("increments both versions when a node drop changes projection membership", () => {
    const context = createContext({
      projection: createProjection({
        nodes: [{ id: "node-a", label: "Node A", active: true }],
        links: [
          {
            id: "edge-1",
            source: "node-a",
            target: "node-b",
            type: "relates_to",
            active: true,
          },
        ],
      }),
    });

    handleNodeDropped(context, {
      key: "node-a",
      attributes: {} as never,
    });

    expect(context.projectionRef.current.nodes).toEqual([]);
    expect(context.projectionRef.current.links).toEqual([]);
    expect(context.projectionRef.current.structureVersion).toBe(1);
    expect(context.projectionRef.current.topologyVersion).toBe(1);
    expect(context.updateProjectionState).toHaveBeenCalledTimes(1);
  });

  it("increments both versions once when the projection is cleared", () => {
    const context = createContext({
      projection: createProjection({
        nodes: [{ id: "node-a", label: "Node A", active: true }],
        links: [
          {
            id: "edge-1",
            source: "node-a",
            target: "node-b",
            type: "relates_to",
            active: true,
          },
        ],
      }),
    });

    handleCleared(context);

    expect(context.projectionRef.current).toMatchObject({
      nodes: [],
      links: [],
      structureVersion: 1,
      topologyVersion: 1,
    });
    expect(context.setGraphProjection).toHaveBeenCalledWith({
      nodes: [],
      links: [],
      structureVersion: 1,
      topologyVersion: 1,
    });
  });

  it("keeps versions stable for structural node updates that don't change membership", () => {
    const context = createContext({
      projection: createProjection({
        nodes: [{ id: "node-a", label: "Node A", type: "Person", active: true }],
        structureVersion: 3,
        topologyVersion: 2,
      }),
      nodes: {
        "node-a": {
          id: "node-a",
          label: "Node A",
          type: "Person",
          active: true,
        },
      },
    });

    // A structural attribute fires the reconciler, but membership is unchanged
    // (still active, no incident edges) so versions stay stable.
    handleNodeAttributesUpdated(context, {
      key: "node-a",
      attributes: {
        active: true,
      } as BrainNodeAttributes,
      data: {
        active: true,
      } as BrainNodeAttributes,
      type: "merge",
    });

    expect(context.projectionRef.current.nodes[0]).toMatchObject({
      id: "node-a",
      label: "Node A",
    });
    expect(context.projectionRef.current.structureVersion).toBe(3);
    expect(context.projectionRef.current.topologyVersion).toBe(2);
    expect(context.updateProjectionState).not.toHaveBeenCalled();
  });

  it("reads what changed from the event, not the node's full attributes (a set of edgeCount is cosmetic)", () => {
    // Real graphology events carry the node's FULL attributes (so `active` is always there);
    // `name` (set/remove) or `data` (merge) says what changed. An ingest writes edgeCount on
    // both ends of every edge: reconciling structure on each was quadratic on large imports.
    const node = { id: "node-a", label: "Node A", type: "Person", active: true, edgeCount: 3 } as BrainNodeAttributes;
    const context = createContext({
      projection: createProjection({ nodes: [{ ...node }], structureVersion: 3, topologyVersion: 2 }),
      nodes: { "node-a": node },
    });
    const edges = vi.spyOn(context.brain.graph, "edges");

    handleNodeAttributesUpdated(context, { key: "node-a", attributes: node, name: "edgeCount", type: "set" });
    handleNodeAttributesUpdated(context, {
      key: "node-a",
      attributes: node,
      data: { edgeCount: 4 } as BrainNodeAttributes,
      type: "merge",
    });

    expect(edges).not.toHaveBeenCalled();
    expect(context.updateProjectionState).not.toHaveBeenCalled();
  });

  it("still reconciles a set of active, even though every event carries active", () => {
    const node = { id: "node-a", label: "Node A", type: "Person", active: false } as BrainNodeAttributes;
    const context = createContext({
      projection: createProjection({ nodes: [{ ...node, active: true }], structureVersion: 3, topologyVersion: 2 }),
      nodes: { "node-a": node },
    });

    handleNodeAttributesUpdated(context, { key: "node-a", attributes: node, name: "active", type: "set" });

    expect(context.projectionRef.current.nodes).toHaveLength(0);
    expect(context.updateProjectionState).toHaveBeenCalledTimes(1);
  });

  it("ignores cosmetic-only attribute updates (no structural reconciliation)", () => {
    const context = createContext({
      projection: createProjection({
        nodes: [{ id: "node-a", label: "Node A", type: "Person", active: true }],
        structureVersion: 3,
        topologyVersion: 2,
      }),
      nodes: {
        "node-a": {
          id: "node-a",
          label: "Node A",
          type: "Person",
          active: true,
          isDimmed: true,
        } as BrainNodeAttributes,
      },
    });

    handleNodeAttributesUpdated(context, {
      key: "node-a",
      attributes: {
        isDimmed: true,
      } as BrainNodeAttributes,
      data: {
        isDimmed: true,
      } as BrainNodeAttributes,
      type: "merge",
    });

    // Cosmetic flags are handled by the AttributeAccumulator → GPU, so the
    // projection reconciler must early-return and never touch structure/state.
    expect(context.projectionRef.current.structureVersion).toBe(3);
    expect(context.projectionRef.current.topologyVersion).toBe(2);
    expect(context.updateProjectionState).not.toHaveBeenCalled();
  });

  it("keeps versions stable for attribute-only edge updates", () => {
    const context = createContext({
      projection: createProjection({
        nodes: [
          { id: "a", label: "A", active: true },
          { id: "b", label: "B", active: true },
        ],
        links: [
          {
            id: "edge-1",
            source: "a",
            target: "b",
            type: "relates_to",
            active: true,
            weight: 1,
          },
        ],
        structureVersion: 4,
        topologyVersion: 4,
      }),
      edges: {
        "edge-1": {
          source: "a",
          target: "b",
          attributes: {
            id: "edge-1",
            source: "a",
            target: "b",
            type: "relates_to",
            active: true,
            weight: 2,
          },
        },
      },
    });

    handleEdgeAttributesUpdated(context, {
      key: "edge-1",
      attributes: {
        weight: 2,
      } as BrainLinkAttributes,
      data: {
        weight: 2,
      } as BrainLinkAttributes,
      type: "merge",
    });

    expect(context.projectionRef.current.links[0]).toMatchObject({
      id: "edge-1",
      weight: 2,
    });
    expect(context.projectionRef.current.structureVersion).toBe(4);
    expect(context.projectionRef.current.topologyVersion).toBe(4);
    expect(context.updateProjectionState).not.toHaveBeenCalled();
  });

  it("increments both versions when a reverse edge is reactivated into the projection", () => {
    const context = createContext({
      projection: createProjection({
        nodes: [
          { id: "a", active: true },
          { id: "b", active: true },
        ] as BrainNodeAttributes[],
        links: [
          {
            id: "edge-a",
            source: "a",
            target: "b",
            type: "relates_to",
            active: true,
          },
        ] as BrainLinkAttributes[],
      }),
      edges: {
        "edge-b": {
          source: "b",
          target: "a",
          attributes: {
            id: "edge-b",
            source: "b",
            target: "a",
            type: "relates_to",
            active: true,
          },
        },
      },
    });

    handleEdgeAttributesUpdated(context, {
      key: "edge-b",
      attributes: {
        id: "edge-b",
        source: "b",
        target: "a",
        active: true,
      } as BrainLinkAttributes,
      data: {
        id: "edge-b",
        source: "b",
        target: "a",
        active: true,
      } as BrainLinkAttributes,
      type: "merge",
    });

    expect(context.projectionRef.current.links).toEqual([
      expect.objectContaining({ id: "edge-a" }),
      expect.objectContaining({ id: "edge-b" }),
    ]);
    expect(context.projectionRef.current.structureVersion).toBe(1);
    expect(context.projectionRef.current.topologyVersion).toBe(1);
    expect(context.updateProjectionState).toHaveBeenCalledTimes(1);
  });
});
