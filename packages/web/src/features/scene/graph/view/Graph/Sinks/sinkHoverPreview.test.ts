import { beforeEach, describe, expect, it } from "vitest";

import {
  clearSemanticSinkPreview,
  previewSemanticSink,
} from "./sinkHoverPreview";

import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { semanticSinkQueryResultId } from "@/entities/query/model/sinkResultId";

const registerSinkResult = (sinkId: string, nodeIds: string[]) => {
  queryResultRegistry.register({
    kind: "generator",
    resultId: semanticSinkQueryResultId(sinkId),
    sourceId: "test-source",
    nodeIds: new Set(nodeIds),
  });
};

describe("sinkHoverPreview", () => {
  beforeEach(() => {
    queryResultRegistry.clear();
    useOntologyPreviewStore.getState().clearAll();
  });

  it("previews the sink query's result nodes on hover", () => {
    registerSinkResult("s1", ["a", "b"]);

    previewSemanticSink("s1");

    expect(useOntologyPreviewStore.getState().previewedNodeIds).toEqual(
      new Set(["a", "b"])
    );
  });

  it("is a no-op for a sink with no result yet (matches empty-row hover)", () => {
    previewSemanticSink("s-empty");

    expect(useOntologyPreviewStore.getState().previewedNodeIds.size).toBe(0);
    // An empty hover must not take ownership: clearing it later must not wipe
    // a preview someone else set in the meantime.
    registerSinkResult("s1", ["a"]);
    previewSemanticSink("s1");
    clearSemanticSinkPreview("s-empty");
    expect(useOntologyPreviewStore.getState().previewedNodeIds).toEqual(
      new Set(["a"])
    );
  });

  it("clears the preview only for the sink that owns it", () => {
    registerSinkResult("s1", ["a"]);
    previewSemanticSink("s1");

    clearSemanticSinkPreview("other");
    expect(useOntologyPreviewStore.getState().previewedNodeIds).toEqual(
      new Set(["a"])
    );

    clearSemanticSinkPreview("s1");
    expect(useOntologyPreviewStore.getState().previewedNodeIds.size).toBe(0);
  });

  it("hands ownership over when hover moves between sinks", () => {
    registerSinkResult("s1", ["a"]);
    registerSinkResult("s2", ["b"]);

    previewSemanticSink("s1");
    previewSemanticSink("s2");
    // The stale pointer-out from s1 (fires after s2's pointer-over when the
    // hit spheres overlap) must not clear s2's preview.
    clearSemanticSinkPreview("s1");

    expect(useOntologyPreviewStore.getState().previewedNodeIds).toEqual(
      new Set(["b"])
    );

    clearSemanticSinkPreview("s2");
    expect(useOntologyPreviewStore.getState().previewedNodeIds.size).toBe(0);
  });
});
