import { describe, expect, it, vi } from "vitest";

import { appendIncidentEdgesForNode } from "./projectionMutationUtils";
import type { GraphProjectionRef } from "./projectionTypes";

import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";

/** Incident-edge append must be O(degree), not O(E): use graphology's `edges(nodeId)`
 * accessor and never scan the whole graph via `forEachEdge`. */
describe("appendIncidentEdgesForNode", () => {
  it("appends incident edges via edges(nodeId) without scanning the whole graph", () => {
    const edgesByNode: Record<string, string[]> = {
      a: ["edge-ab"],
      b: ["edge-ab"],
    };
    const edgeData: Record<
      string,
      { source: string; target: string; attributes: BrainLinkAttributes }
    > = {
      "edge-ab": {
        source: "a",
        target: "b",
        attributes: {
          id: "edge-ab",
          source: "a",
          target: "b",
          type: "relates_to",
          active: true,
        } as BrainLinkAttributes,
      },
      // An unrelated edge that must never be visited for node "a".
      "edge-cd": {
        source: "c",
        target: "d",
        attributes: {
          id: "edge-cd",
          source: "c",
          target: "d",
          type: "relates_to",
          active: true,
        } as BrainLinkAttributes,
      },
    };

    const forEachEdge = vi.fn();
    const edges = vi.fn((nodeId?: string) =>
      nodeId ? edgesByNode[nodeId] ?? [] : Object.keys(edgeData)
    );

    const brain = {
      graph: {
        forEachEdge,
        edges,
        extremities: (edgeKey: string) => {
          const edge = edgeData[edgeKey]!;
          return [edge.source, edge.target] as [string, string];
        },
        getEdgeAttributes: (edgeKey: string) => edgeData[edgeKey]?.attributes,
      },
    } as unknown as GraphologyBrain;

    const projectionRef: GraphProjectionRef = {
      current: {
        nodes: [],
        links: [],
        structureVersion: 0,
        topologyVersion: 0,
      },
    };

    const nodeById = new Map<string, BrainNodeAttributes>([
      ["a", { id: "a", active: true } as BrainNodeAttributes],
      ["b", { id: "b", active: true } as BrainNodeAttributes],
    ]);

    const structureChanged = appendIncidentEdgesForNode({
      brain,
      projectionRef,
      nodeById,
      nodeId: "a",
    });

    // O(degree): used the incident-edge accessor, never the whole-graph scan.
    expect(edges).toHaveBeenCalledWith("a");
    expect(forEachEdge).not.toHaveBeenCalled();

    // Behavior preserved: the incident edge was appended, the unrelated one wasn't.
    expect(structureChanged).toBe(true);
    expect(projectionRef.current.links).toEqual([
      expect.objectContaining({ id: "edge-ab" }),
    ]);
  });
});
