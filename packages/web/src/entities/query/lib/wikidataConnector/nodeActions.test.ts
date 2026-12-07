import { afterEach, describe, expect, it, vi } from "vitest";

import { anchorSinkFromNode, expandWikidataNode, resolveNodeIdentity } from "./nodeActions";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { registerProducerResult } from "@/entities/query/lib/queryResultRegistryStore";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { semanticSinkQueryResultId } from "@/entities/query/model/sinkResultId";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

// Mock runNamedQuery to avoid async execution in tests
vi.mock("@/entities/query/lib/runNamedQuery", () => ({
  runNamedQuery: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => {
  useNamedQueryStore.getState().clear();
});

describe("nodeActions", () => {
  it("resolveNodeIdentity returns entityId, sourceId, and nodeLabel when node exists with label", () => {
    const brain = createGraphologyBrain();
    const nodeId = "wd-1";
    brain.mutate.addNode(nodeId, {
      id: nodeId,
      label: "Joachim W. Engels",
      type: "Person",
      properties: { wikidataId: "Q1690549", sourceId: "wikidata-source" },
    });

    useGraphStore.setState({ brain });

    const identity = resolveNodeIdentity({
      nodeId,
      sourceId: "wikidata-source",
    });

    expect(identity).not.toBeNull();
    expect(identity?.entityId).toBe("Q1690549");
    expect(identity?.sourceId).toBe("wikidata-source");
    expect(identity?.nodeLabel).toBe("Joachim W. Engels");
  });

  it("resolveNodeIdentity returns entityId and sourceId without nodeLabel when node has no label", () => {
    const brain = createGraphologyBrain();
    const nodeId = "wd-2";
    brain.mutate.addNode(nodeId, {
      id: nodeId,
      label: "",
      type: "Thing",
      properties: { wikidataId: "Q999", sourceId: "wikidata-source" },
    });

    useGraphStore.setState({ brain });

    const identity = resolveNodeIdentity({
      nodeId,
      sourceId: "wikidata-source",
    });

    expect(identity).not.toBeNull();
    expect(identity?.entityId).toBe("Q999");
    expect(identity?.sourceId).toBe("wikidata-source");
    expect(identity?.nodeLabel).toBe("");
  });

  it("expandWikidataNode creates query with human-readable label when node has label", async () => {
    const brain = createGraphologyBrain();
    const nodeId = "wd-1";
    brain.mutate.addNode(nodeId, {
      id: nodeId,
      label: "Joachim W. Engels",
      type: "Person",
      properties: { wikidataId: "Q1690549", sourceId: "wikidata-source" },
    });

    useGraphStore.setState({ brain });

    const sourceQuery: NamedQuery = {
      id: "seed-source",
      handle: "seedsource",
      // The query that materialized the node: a depth-0 lookup (the former seed).
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "wikidata-source",
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q1690549", label: "Joachim W. Engels" },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
      },
    };
    useNamedQueryStore.getState().upsert(sourceQuery);
    registerProducerResult({
      kind: "materialization",
      resultId: resultIdForNamedQuery(sourceQuery),
      sourceId: "wikidata-source",
      materializationId: sourceQuery.id,
      nodeIds: new Set([nodeId]),
    });

    await expandWikidataNode({
      nodeId,
      sourceId: "wikidata-source",
    });

    // Get fresh state after potential async operation
    const freshQueries = useNamedQueryStore.getState().queries;
    const query = freshQueries.find((q) => q.id === "wikidata:expand:Q1690549");
    expect(query).toBeDefined();
    expect(query?.label).toBe("Expand: Joachim W. Engels");
    // #150 (reversing #58): the expand gesture now opens its new nodes unlabelled; T labels them.
    expect(query?.origin).toBe("user");
    expect(query?.labelsEnabled).toBeUndefined();
    // The expanded node exists only because the owning query materialized it —
    // that ownership edge stays durable so removal can cascade.
    expect(query?.parentId).toBe(sourceQuery.id);
    // One durable lookup, NOT a seed+expand compound: a lookup returns its root
    // alongside the neighbors, so there is no seed prerequisite to sequence.
    expect(query?.producer).toEqual({
      kind: "remote",
      plan: {
        kind: "remote",
        connectorId: "wikidata",
        sourceId: "wikidata-source",
        sourceName: "Wikidata",
        operation: {
          kind: "lookup",
          entity: { id: "Q1690549", label: "Joachim W. Engels" },
          depth: 1,
          direction: "both",
          limit: LOOKUP_LIMIT_DEFAULT,
        },
      },
    });
  });

  it("anchorSinkFromNode mints a semantic query under the anchor-sink id convention", () => {
    const brain = createGraphologyBrain();
    const nodeId = "wd-anchor";
    brain.mutate.addNode(nodeId, {
      id: nodeId,
      label: "Douglas Adams",
      type: "Person",
      properties: { wikidataId: "Q42", sourceId: "wikidata-source" },
    });
    useGraphStore.setState({ brain });

    anchorSinkFromNode({ nodeId, sourceId: "wikidata-source" });

    const query = useNamedQueryStore
      .getState()
      .queries.find((q) => q.id === "wikidata:anchor-sink:Q42");
    expect(query).toBeDefined();
    expect(query?.label).toBe("Similar to Douglas Adams");
    // The `semantic` verb authors a SINK, not a remote plan (owner ruling): a
    // sink names no source, it scores what is already in scene.
    expect(query?.producer.kind).toBe("sink");
    if (query?.producer.kind === "sink") {
      expect(query.producer.text).toBe("Douglas Adams");
      expect(query.producer.scope).toBe("attached-scene");
    }
  });

  // SU1×EC5 merge parity: the store registers the sink's scored record at
  // `semanticSinkQueryResultId(sinkId)` where sinkId = this query's id; every
  // reference resolves via `resultIdForNamedQuery`. Both MUST land on the same
  // id, or `@handle.minScore` / the SU2 generator branch read an empty record.
  it("anchorSinkFromNode's resultId matches the store's canonical sink registry id", () => {
    const brain = createGraphologyBrain();
    const nodeId = "wd-anchor-parity";
    brain.mutate.addNode(nodeId, {
      id: nodeId,
      label: "Douglas Adams",
      type: "Person",
      properties: { wikidataId: "Q42", sourceId: "wikidata-source" },
    });
    useGraphStore.setState({ brain });

    anchorSinkFromNode({ nodeId, sourceId: "wikidata-source" });

    const query = useNamedQueryStore
      .getState()
      .queries.find((q) => q.id === "wikidata:anchor-sink:Q42");
    expect(query).toBeDefined();
    expect(resultIdForNamedQuery(query!)).toBe(
      semanticSinkQueryResultId("wikidata:anchor-sink:Q42")
    );
  });

  it("anchorSinkFromNode reuses the existing sink for the same entity (no duplicate)", () => {
    const brain = createGraphologyBrain();
    const nodeId = "wd-anchor2";
    brain.mutate.addNode(nodeId, {
      id: nodeId,
      label: "Douglas Adams",
      type: "Person",
      properties: { wikidataId: "Q42", sourceId: "wikidata-source" },
    });
    useGraphStore.setState({ brain });

    anchorSinkFromNode({ nodeId, sourceId: "wikidata-source" });
    anchorSinkFromNode({ nodeId, sourceId: "wikidata-source" });

    const matches = useNamedQueryStore
      .getState()
      .queries.filter((q) => q.id === "wikidata:anchor-sink:Q42");
    expect(matches).toHaveLength(1);
  });

  it("expandWikidataNode falls back to QID label when node has no label", async () => {
    const brain = createGraphologyBrain();
    const nodeId = "wd-2";
    brain.mutate.addNode(nodeId, {
      id: nodeId,
      label: "",
      type: "Thing",
      properties: { wikidataId: "Q999", sourceId: "wikidata-source" },
    });

    useGraphStore.setState({ brain });

    await expandWikidataNode({
      nodeId,
      sourceId: "wikidata-source",
    });

    // Get fresh state after potential async operation
    const freshQueries = useNamedQueryStore.getState().queries;
    const query = freshQueries.find((q) => q.id === "wikidata:expand:Q999");
    expect(query).toBeDefined();
    expect(query?.label).toBe("Expand Wikidata: Q999");
    // With no node label, the QID stands in as the lookup entity's label too.
    expect(query?.producer.kind).toBe("remote");
    if (query?.producer.kind === "remote") {
      expect(query.producer.plan.operation).toEqual({
        kind: "lookup",
        entity: { id: "Q999", label: "Q999" },
        depth: 1,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      });
    }
  });
});
