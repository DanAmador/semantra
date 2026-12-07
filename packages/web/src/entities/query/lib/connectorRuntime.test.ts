import { afterEach, describe, expect, it } from "vitest";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import "@/entities/query/lib/connectors";
import {
  connectorDefaultSceneEntry,
  connectorRuntimeSourceNodeCount,
  connectorShouldLoadAllOnSceneEntry,
  connectorSupports,
  connectorUsesClientFetch,
  deriveConnectorRuntimeSnapshot,
  isConnectorNodeExpansionLoaded,
} from "@/entities/query/lib/connectorRuntime";
import { connectorRegistry } from "@/entities/query/model/connector";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

afterEach(() => {
  useNamedQueryStore.getState().clear();
});

describe("connectorRuntime", () => {
  it("centralizes static connector behavior gates", () => {
    expect(connectorSupports("imported", "load")).toBe(true);
    expect(connectorSupports("wikidata", "load")).toBe(false);
    expect(connectorSupports("wikidata", "path")).toBe(true);
    expect(connectorSupports(undefined, "load")).toBe(false);
    expect(connectorSupports(undefined, "load", { whenConnectorIdMissing: true })).toBe(true);

    expect(connectorUsesClientFetch("wikidata")).toBe(true);
    expect(connectorUsesClientFetch("imported")).toBe(true);
    expect(connectorUsesClientFetch(undefined)).toBe(false);

    expect(connectorDefaultSceneEntry("wikidata")).toBe("seedPrompt");
    expect(connectorShouldLoadAllOnSceneEntry("wikidata")).toBe(false);
  });

  it("derives node ownership through the single-owner connector registry", () => {
    const brain = createGraphologyBrain();
    // No connector claims a node with neither a QID nor an imported Dataset id: it has no owner.
    brain.mutate.addNode("group-1", { id: "group-1", label: "A Group", type: "Thing" });
    brain.mutate.addNode("wd-1", {
      id: "wd-1",
      label: "Douglas Adams",
      type: "Person",
      properties: { wikidataId: "Q42", sourceId: "wikidata-source" },
    });

    const wikidata = connectorRegistry.forId("wikidata");

    const wikidataRuntime = deriveConnectorRuntimeSnapshot({
      connector: wikidata,
      brain,
    });

    expect(connectorRegistry.forConnector(brain.graph.getNodeAttributes("group-1")!)).toBeUndefined();
    expect(wikidataRuntime.nodes.map((node) => node.nodeId)).toEqual(["wd-1"]);
    expect(wikidataRuntime.remoteExpandableNodeCount).toBe(1);
    expect(wikidataRuntime.remoteExpandedNodeCount).toBe(0);
  });

  it("reports connector-owned remote expansion state from materialized queries", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("wd-1", {
      id: "wd-1",
      label: "Douglas Adams",
      type: "Person",
      properties: { wikidataId: "Q42", sourceId: "wikidata-source" },
    });
    brain.mutate.addNode("wd-leaf", {
      id: "wd-leaf",
      label: "Leaf",
      type: "Thing",
      properties: { sourceId: "wikidata-source" },
    });

    expect(isConnectorNodeExpansionLoaded(brain, "wd-1")).toBe(false);

    useNamedQueryStore.getState().upsert({
      id: "wikidata:expand:Q42",
      handle: "wikidataexpandq42",
      label: "Expand Wikidata: Q42",
      origin: "user",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "wikidata-source",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q42", label: "Douglas Adams" },
            depth: 1,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
      },
    });
    useNamedQueryStore.getState().setStatus("wikidataexpandq42", {
      state: "done",
      materializations: [
        {
          sourceId: "wikidata-source",
          payload: {
            nodes: [{ id: "wd-leaf", label: "Leaf", type: "Thing" }],
            links: [],
          },
        },
      ],
    });

    const wikidataRuntime = deriveConnectorRuntimeSnapshot({
      connector: connectorRegistry.forId("wikidata"),
      brain,
      queries: useNamedQueryStore.getState().queries,
      status: useNamedQueryStore.getState().status,
    });

    expect(isConnectorNodeExpansionLoaded(brain, "wd-1")).toBe(true);
    expect(wikidataRuntime.materializedQueryCount).toBe(1);
    expect(wikidataRuntime.remoteExpandedNodeCount).toBe(1);
  });

  it("counts source nodes across base and compound runtime source ids", () => {
    const brain = createGraphologyBrain();
    brain.mutate.addNode("base", {
      id: "base",
      label: "Base",
      type: "Thing",
      sourceId: "source-a",
      properties: { wikidataId: "Q1" },
    });
    brain.mutate.addNode("compound", {
      id: "compound",
      label: "Compound",
      type: "Thing",
      sourceId: "source-a:load:compound",
      properties: { wikidataId: "Q2" },
    });
    brain.mutate.addNode("other", {
      id: "other",
      label: "Other",
      type: "Thing",
      sourceId: "source-b",
      properties: { wikidataId: "Q3" },
    });

    const runtime = deriveConnectorRuntimeSnapshot({
      connector: connectorRegistry.forId("wikidata"),
      brain,
    });

    expect(connectorRuntimeSourceNodeCount(runtime, "source-a")).toBe(2);
    expect(connectorRuntimeSourceNodeCount(runtime, "source-b")).toBe(1);
  });
});
