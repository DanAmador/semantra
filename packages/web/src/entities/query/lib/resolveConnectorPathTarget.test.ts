import { beforeEach, describe, expect, it, vi } from "vitest";

const hasNode = vi.fn();
const getNodeAttributes = vi.fn();

vi.mock("@/entities/brain/store", () => ({
  useGraphStore: {
    getState: () => ({ brain: { graph: { hasNode, getNodeAttributes } } }),
  },
}));

import { resolveConnectorPathTarget } from "./resolveConnectorPathTarget";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import {
  registerConnectors,
  type ConnectorDefinition,
  type ConnectorId,
} from "@/entities/query/model/connector";

// A synthetic path-capable connector, distinct from the production ones, so
// this test doesn't depend on Wikidata specifics — the resolver must work for
// ANY connector that declares the "path" capability.
const pathConnector: ConnectorDefinition = {
  id: "test-path" as ConnectorId,
  label: "Test Path Connector",
  materialization: "client-fetch",
  defaultSceneEntry: "none",
  capabilities: new Set(["path"]),
  ownsNode: (node) => typeof node.properties?.testPathId === "string",
  suggestCommands: () => [],
  executeRemoteQuery: () => Promise.reject(new Error("not implemented in test")),
  supportsRemoteOperation: (operation) => operation === "path",
};

// A connector that owns nodes but does NOT declare "path".
const noPathConnector: ConnectorDefinition = {
  id: "test-nopath" as ConnectorId,
  label: "Test No-Path Connector",
  materialization: "client-fetch",
  defaultSceneEntry: "none",
  capabilities: new Set(["search"]),
  ownsNode: (node) => typeof node.properties?.noPathId === "string",
  suggestCommands: () => [],
  executeRemoteQuery: () => Promise.reject(new Error("not implemented in test")),
  supportsRemoteOperation: () => false,
};

registerConnectors([pathConnector, noPathConnector]);

const nodeAttrs = (properties: Record<string, unknown>): BrainNodeAttributes =>
  ({ properties }) as unknown as BrainNodeAttributes;

describe("resolveConnectorPathTarget", () => {
  beforeEach(() => {
    hasNode.mockReset();
    getNodeAttributes.mockReset();
  });

  it("returns the connectorId + node's own sourceId when both nodes are owned by the same path-capable connector", () => {
    hasNode.mockReturnValue(true);
    getNodeAttributes.mockImplementation((id: string) => {
      if (id === "start") return nodeAttrs({ testPathId: "Q1", sourceId: "source-a" });
      if (id === "target") return nodeAttrs({ testPathId: "Q2", sourceId: "source-a" });
      return undefined;
    });

    const result = resolveConnectorPathTarget("start", "target");

    expect(result).toEqual({ connectorId: "test-path", sourceId: "source-a" });
  });

  it("returns null when the node has no owning connector", () => {
    hasNode.mockReturnValue(true);
    getNodeAttributes.mockImplementation((id: string) => {
      if (id === "start") return nodeAttrs({ sourceId: "source-a" });
      if (id === "target") return nodeAttrs({ testPathId: "Q2", sourceId: "source-a" });
      return undefined;
    });

    expect(resolveConnectorPathTarget("start", "target")).toBeNull();
  });

  it("regression: with two sources of the same connector type, resolves to the node's OWN sourceId, not an arbitrary attached source", () => {
    hasNode.mockReturnValue(true);
    getNodeAttributes.mockImplementation((id: string) => {
      // Both nodes are owned by the same connector type but belong to different
      // sources of that same connector — the resolver must use each node's own
      // sourceId, never "whichever attached source happened to be first".
      if (id === "start") return nodeAttrs({ testPathId: "Q1", sourceId: "source-b" });
      if (id === "target") return nodeAttrs({ testPathId: "Q2", sourceId: "source-b" });
      return undefined;
    });

    const result = resolveConnectorPathTarget("start", "target");

    expect(result?.sourceId).toBe("source-b");
    expect(result?.sourceId).not.toBe("source-a");
  });

  it("returns null when start and target are owned by different connectors", () => {
    hasNode.mockReturnValue(true);
    getNodeAttributes.mockImplementation((id: string) => {
      if (id === "start") return nodeAttrs({ testPathId: "Q1", sourceId: "source-a" });
      if (id === "target") return nodeAttrs({ noPathId: "n2", sourceId: "source-a" });
      return undefined;
    });

    expect(resolveConnectorPathTarget("start", "target")).toBeNull();
  });

  it("returns null when the owning connector does not declare the 'path' capability", () => {
    hasNode.mockReturnValue(true);
    getNodeAttributes.mockImplementation((id: string) => {
      if (id === "start") return nodeAttrs({ noPathId: "n1", sourceId: "source-a" });
      if (id === "target") return nodeAttrs({ noPathId: "n2", sourceId: "source-a" });
      return undefined;
    });

    expect(resolveConnectorPathTarget("start", "target")).toBeNull();
  });
});
