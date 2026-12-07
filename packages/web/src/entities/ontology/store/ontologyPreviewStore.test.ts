import { afterEach, describe, expect, it } from "vitest";

import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";

describe("ontologyPreviewStore", () => {
  afterEach(() => {
    useOntologyPreviewStore.getState().clearAll();
  });

  it("supports node-only preview without previewing edges", () => {
    useOntologyPreviewStore
      .getState()
      .setPreview(new Set(["node-1", "node-2"]), null);

    const state = useOntologyPreviewStore.getState();
    expect(state.previewedNodeIds).toEqual(new Set(["node-1", "node-2"]));
    expect(state.previewedEdgeKeys).toEqual(new Set());
    expect(state.highlightedEdgeKeys).toEqual(new Set());
  });

  it("tracks ontology edge highlight separately from preview state", () => {
    useOntologyPreviewStore.getState().setPreview(new Set(["node-1"]), null);
    useOntologyPreviewStore
      .getState()
      .setHighlightedEdges(new Set(["edge-1", "edge-2"]));

    const state = useOntologyPreviewStore.getState();
    expect(state.previewedNodeIds).toEqual(new Set(["node-1"]));
    expect(state.previewedEdgeKeys).toEqual(new Set());
    expect(state.highlightedEdgeKeys).toEqual(new Set(["edge-1", "edge-2"]));
  });

  it("clears preview state without clearing ontology edge highlight", () => {
    useOntologyPreviewStore
      .getState()
      .setPreview(new Set(["node-1"]), new Set(["edge-preview"]));
    useOntologyPreviewStore.getState().setHighlightedEdges(new Set(["edge-1"]));

    useOntologyPreviewStore.getState().clearPreview();

    const state = useOntologyPreviewStore.getState();
    expect(state.previewedNodeIds).toEqual(new Set());
    expect(state.previewedEdgeKeys).toEqual(new Set());
    expect(state.highlightedEdgeKeys).toEqual(new Set(["edge-1"]));
  });

  it("clears all ontology hover state together", () => {
    useOntologyPreviewStore
      .getState()
      .setPreview(new Set(["node-1"]), new Set(["edge-preview"]));
    useOntologyPreviewStore.getState().setHighlightedEdges(new Set(["edge-1"]));

    useOntologyPreviewStore.getState().clearAll();

    const state = useOntologyPreviewStore.getState();
    expect(state.previewedNodeIds).toEqual(new Set());
    expect(state.previewedEdgeKeys).toEqual(new Set());
    expect(state.highlightedEdgeKeys).toEqual(new Set());
  });
});
