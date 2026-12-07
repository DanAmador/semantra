import { beforeEach, describe, expect, it } from "vitest";

// Register the real connectors (wikidata + imported) so resolution is tested
// against the production registry, not an empty one.
import "@/entities/query/lib/connectors";

import type { BrainNodeAttributes } from "@/entities/brain/model/graphologyBrain.types";
import { useGraphStore } from "@/entities/brain/store";
import {
  connectorRegistry,
  registerConnectors,
  type ConnectorDefinition,
  type ConnectorId,
} from "@/entities/query/model/connector";

// Extensibility proof: a new connector contributes a card, a node action, and palette
// suggestions purely by implementing `ConnectorDefinition` and registering it, with zero
// edits to feature components (which read the registry generically).
const asNode = (properties: Record<string, unknown>): BrainNodeAttributes =>
  ({ id: "n1", properties }) as unknown as BrainNodeAttributes;

const codebaseConnector: ConnectorDefinition = {
  // A hypothetical third connector; cast since the production `ConnectorId` union is closed.
  // This proves the mechanism, not a shipped id.
  id: "codebase" as ConnectorId,
  label: "Codebase",
  materialization: "client-fetch",
  defaultSceneEntry: "none",
  capabilities: new Set(["search"]),
  ownsNode: (node) => typeof node.properties?.codebasePath === "string",
  card: { iconKey: "codebase", typeLabel: "Codebase" },
  nodeContextActions: [{ id: "codebase:open", label: "Open file", run: () => {} }],
  suggestCommands: () => [],
  executeRemoteQuery: () => Promise.reject(new Error("not implemented in test")),
  supportsRemoteOperation: (operation) => operation === "lookup",
};

describe("connector registry extensibility", () => {
  registerConnectors([codebaseConnector]);

  it("surfaces a newly-registered connector's capabilities through the registry", () => {
    const resolved = connectorRegistry.get("codebase" as ConnectorId);
    expect(resolved).toBe(codebaseConnector);
    expect(resolved?.card?.typeLabel).toBe("Codebase");
    expect(resolved?.nodeContextActions?.[0]?.label).toBe("Open file");
    expect(resolved?.capabilities.has("search")).toBe(true);
  });

  it("resolves the single owning connector for a node it owns", () => {
    const owner = connectorRegistry.forConnector(asNode({ codebasePath: "src/a.ts" }));
    expect(owner?.id).toBe("codebase");
  });

  it("does not steal ownership of other connectors' nodes (single-owner)", () => {
    const wikidataNode = connectorRegistry.forConnector(asNode({ wikidataId: "Q42" }));
    expect(wikidataNode?.id).toBe("wikidata");

    // A node no connector claims has no owner: there is no fallback owner.
    expect(connectorRegistry.forConnector(asNode({ extractedAttributes: {} }))).toBeUndefined();
  });

  it("includes the connector in the merge set used by parseCommandText", () => {
    expect(connectorRegistry.all().some((c) => (c.id as string) === "codebase")).toBe(true);
  });

  it("declares the capabilities each connector supports (verb routing)", () => {
    // Wikidata owns path + seed + entity search (client-fetch) and `semantic` for sink
    // scoring. It has no whole graph to `load`: a saved Workspace re-runs its queries.
    const wikidata = connectorRegistry.get("wikidata" as ConnectorId);
    expect(wikidata?.capabilities.has("path")).toBe(true);
    expect(wikidata?.capabilities.has("seed")).toBe(true);
    expect(wikidata?.capabilities.has("search")).toBe(true);
    expect(wikidata?.capabilities.has("load")).toBe(false);
    expect(wikidata?.capabilities.has("semantic")).toBe(true);

    // An imported file loads whole. It is semantic-capable, but a Dataset offers it only when its
    // file stores meaning (a Corpus's vectors): the semantic fan-out asks `storesMeaning`, so a
    // file without vectors is never offered under `semantic`.
    const imported = connectorRegistry.get("imported" as ConnectorId);
    expect(imported?.capabilities.has("load")).toBe(true);
    expect(imported?.capabilities.has("semantic")).toBe(true);
    expect(imported?.storesMeaning?.("imported-no-such-dataset")).toBe(false);
  });

  describe("CU7 — revert dispatches through the registry-resolved owner", () => {
    const brain = () => useGraphStore.getState().brain;

    const resetGraph = () => {
      const b = brain();
      const edges: string[] = [];
      b.graph.forEachEdge((key) => edges.push(key));
      for (const key of edges) if (b.graph.hasEdge(key)) b.mutate.dropEdge(key);
      const nodes: string[] = [];
      b.graph.forEachNode((id) => nodes.push(id));
      for (const id of nodes) if (b.graph.hasNode(id)) b.mutate.dropNode(id);
      useGraphStore.setState({ sourceIndex: new Map() });
    };

    beforeEach(resetGraph);

    it("resolves the wikidata node's owner via the registry (not a direct import) and its revert hook performs the real ref-counted revert", () => {
      brain().mutate.addNode("Q1", {
        label: "Q1",
        properties: { wikidataId: "Q1", provenanceRunIds: ["run-1"] },
      } as never);

      // Mirror the exact NodeDetailsPanel dispatch chain: connectorForNode/
      // forConnector resolves the owning ConnectorDefinition from the node's
      // attributes, then the caller invokes `owner.revert?.(runId)` — no
      // direct import of `revertWikidataJob` involved.
      const owner = connectorRegistry.forConnector(
        brain().graph.getNodeAttributes("Q1") as BrainNodeAttributes
      );
      expect(owner?.id).toBe("wikidata");
      expect(typeof owner?.revert).toBe("function");

      owner?.revert?.("run-1");

      // Real revert semantics: the last-referencing run being reverted drops
      // the now-orphaned node, proving this isn't a no-op/stub hook.
      expect(brain().graph.hasNode("Q1")).toBe(false);
    });
  });
});
