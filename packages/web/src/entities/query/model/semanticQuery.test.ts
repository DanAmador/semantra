import { describe, expect, it } from "vitest";

import {
  SEMANTIC_QUERY_SOURCE,
  anchorSinkDescriptorId,
  datasetAnchorSinkDescriptorId,
  readAnchorEntityId,
  readDatasetAnchorSinkId,
  readSemanticQueryParams,
  semanticQueryDescriptor,
} from "./semanticQuery";

describe("semanticQuery descriptor (connector-agnostic source tag)", () => {
  it("mints the connector-agnostic 'semantic' source", () => {
    const descriptor = semanticQueryDescriptor("q1", {
      queryText: "hero",
      threshold01: 0.5,
      limit: 10,
      scope: "attached-scene",
    });
    expect(descriptor.source).toBe(SEMANTIC_QUERY_SOURCE);
    expect(descriptor.source).toBe("semantic");
  });

  it("reads params from the semantic source tag", () => {
    const params = {
      queryText: "hero",
      threshold01: 0.4,
      limit: 20,
      scope: "attached-scene" as const,
    };
    expect(
      readSemanticQueryParams({ id: "a", source: "semantic", params })?.queryText
    ).toBe("hero");
  });

  it("returns null for a non-semantic source", () => {
    expect(
      readSemanticQueryParams({
        id: "c",
        source: "wikidata:seed",
        params: { queryText: "x" },
      })
    ).toBeNull();
  });
});

describe("anchor-sink params (node-anchored local-cosine sink)", () => {
  it("round-trips anchorNodeId through descriptor.params", () => {
    const descriptor = semanticQueryDescriptor("wikidata:anchor-sink:Q42", {
      queryText: "Douglas Adams",
      threshold01: 0.5,
      limit: 500,
      scope: "attached-scene",
      mode: "sink",
      anchorNodeId: "Q42",
    });
    const read = readSemanticQueryParams(descriptor);
    expect(read?.anchorNodeId).toBe("Q42");
    expect(read?.mode).toBe("sink");
  });

  it("hydrates when anchorNodeId is set even with an empty queryText (label optional)", () => {
    const read = readSemanticQueryParams({
      id: "wikidata:anchor-sink:Q42",
      source: "semantic",
      params: { anchorNodeId: "Q42", queryText: "" },
    });
    expect(read).not.toBeNull();
    expect(read?.anchorNodeId).toBe("Q42");
  });

  it("returns null when BOTH queryText and anchorNodeId are absent", () => {
    expect(
      readSemanticQueryParams({ id: "d", source: "semantic", params: {} })
    ).toBeNull();
  });

  it("ignores a non-string / empty anchorNodeId", () => {
    const read = readSemanticQueryParams({
      id: "e",
      source: "semantic",
      params: { queryText: "hero", anchorNodeId: "" },
    });
    expect(read?.anchorNodeId).toBeUndefined();
  });

  it("mints and parses the anchor-sink descriptor id convention", () => {
    expect(anchorSinkDescriptorId("Q42")).toBe("wikidata:anchor-sink:Q42");
    expect(readAnchorEntityId("wikidata:anchor-sink:Q42")).toBe("Q42");
    expect(readAnchorEntityId("semantic:sink:foo")).toBeNull();
    expect(readAnchorEntityId("wikidata:anchor-sink:")).toBeNull();
  });

  it("round-trips a Dataset anchor including the Dataset ID and the whole scene node ID", () => {
    const nodeId = "imported-vault:notes/台北: 100%.md";
    const id = datasetAnchorSinkDescriptorId(nodeId);
    expect(readDatasetAnchorSinkId(id)).toEqual({ datasetId: "imported-vault", nodeId });
    expect(readAnchorEntityId(id)).toBeNull();
    expect(readDatasetAnchorSinkId(anchorSinkDescriptorId("Q42"))).toBeNull();
    expect(readDatasetAnchorSinkId(datasetAnchorSinkDescriptorId("imported-vault:"))).toBeNull();
  });
});
