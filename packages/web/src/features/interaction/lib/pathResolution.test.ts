import { describe, expect, it } from "vitest";

import { resolvePathPlan } from "./pathResolution";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import {
  registerConnectors,
  type ConnectorDefinition,
  type ConnectorId,
} from "@/entities/query/model/connector";

// A synthetic path-capable connector, distinct from the production ones, so
// this test doesn't depend on Wikidata specifics; resolvePathPlan must work
// for ANY connector that declares the "path" capability, via the shared
// resolveConnectorPathTarget seam (never re-implemented here).
const pathConnector: ConnectorDefinition = {
  id: "test-path" as ConnectorId,
  label: "Test Path Connector",
  materialization: "client-fetch",
  defaultSceneEntry: "none",
  capabilities: new Set(["path"]),
  ownsNode: (node) => typeof node.properties?.testPathId === "string",
  suggestCommands: () => [],
  supportsRemoteOperation: (operation) => operation === "path",
  executeRemoteQuery: () => Promise.reject(new Error("not implemented in test")),
};

registerConnectors([pathConnector]);

const seedBrain = () => {
  const brain = createGraphologyBrain();
  useGraphStore.setState({ brain, sourceIndex: new Map() });
  return brain;
};

describe("resolvePathPlan", () => {
  it("returns a 'connector' plan when both nodes are owned by the same path-capable connector", () => {
    const brain = seedBrain();
    brain.mutate.addNode("a", {
      id: "a",
      label: "Node A",
      type: "Node",
      active: true,
      properties: { testPathId: "Q1", sourceId: "source-1" },
    });
    brain.mutate.addNode("b", {
      id: "b",
      label: "Node B",
      type: "Node",
      active: true,
      properties: { testPathId: "Q2", sourceId: "source-1" },
    });

    const plan = resolvePathPlan(brain, "a", "b");

    expect(plan).toEqual({
      type: "connector",
      connectorId: "test-path",
      sourceId: "source-1",
      sourceEntityId: "a",
      sourceLabel: "Node A",
      targetEntityId: "b",
      targetLabel: "Node B",
    });
  });

  it("returns a 'local' plan when neither node is owned by a path-capable connector", () => {
    const brain = seedBrain();
    brain.mutate.addNode("a", { id: "a", label: "Node A", type: "Node", active: true });
    brain.mutate.addNode("b", { id: "b", label: "Node B", type: "Node", active: true });
    brain.mutate.addEdge("e1", "a", "b", { id: "e1", source: "a", target: "b", type: "link", active: true });

    const plan = resolvePathPlan(brain, "a", "b");

    expect(plan).toEqual({ type: "local", anchorNodeId: "a", targetNodeId: "b" });
  });

  it("returns a 'local' plan for a disconnected pair (no path exists) — the local branch owns the no-path case, not resolvePathPlan", () => {
    const brain = seedBrain();
    brain.mutate.addNode("a", { id: "a", label: "Node A", type: "Node", active: true });
    brain.mutate.addNode("isolated", { id: "isolated", label: "Isolated", type: "Node", active: true });

    const plan = resolvePathPlan(brain, "a", "isolated");

    expect(plan).toEqual({ type: "local", anchorNodeId: "a", targetNodeId: "isolated" });
  });

  it("returns null when either node is missing from the graph", () => {
    const brain = seedBrain();
    brain.mutate.addNode("a", { id: "a", label: "Node A", type: "Node", active: true });

    expect(resolvePathPlan(brain, "a", "missing")).toBeNull();
    expect(resolvePathPlan(brain, "missing", "a")).toBeNull();
  });

  it("falls back to 'local' when both nodes are owned by the connector but it lacks a sourceId", () => {
    const brain = seedBrain();
    brain.mutate.addNode("a", {
      id: "a",
      label: "Node A",
      type: "Node",
      active: true,
      properties: { testPathId: "Q1" },
    });
    brain.mutate.addNode("b", {
      id: "b",
      label: "Node B",
      type: "Node",
      active: true,
      properties: { testPathId: "Q2" },
    });

    const plan = resolvePathPlan(brain, "a", "b");

    expect(plan).toEqual({ type: "local", anchorNodeId: "a", targetNodeId: "b" });
  });

  it("uses each node's own sourceId, not an arbitrary attached source, when connectors match across different sources", () => {
    const brain = seedBrain();
    brain.mutate.addNode("a", {
      id: "a",
      label: "Node A",
      type: "Node",
      active: true,
      properties: { testPathId: "Q1", sourceId: "source-b" },
    });
    brain.mutate.addNode("b", {
      id: "b",
      label: "Node B",
      type: "Node",
      active: true,
      properties: { testPathId: "Q2", sourceId: "source-b" },
    });

    const plan = resolvePathPlan(brain, "a", "b");

    expect(plan?.type).toBe("connector");
    if (plan?.type === "connector") {
      expect(plan.sourceId).toBe("source-b");
    }
  });
});
