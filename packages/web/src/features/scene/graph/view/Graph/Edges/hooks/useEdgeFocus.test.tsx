// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { BatchedEdgesMaterial } from "../BatchedEdgesMaterial";
import { publishEdgeFocus } from "../edgeGroups";

import { useEdgeFocus } from "./useEdgeFocus";

import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";

afterEach(() => {
  cleanup();
  useOntologyPreviewStore.getState().clearAll();
  publishEdgeFocus(null);
  useSelectionStore.getState().clear("all");
});

describe("useEdgeFocus", () => {
  it("dims the rest of the links while anything is previewed (Blueprint, Filters, Queries)", () => {
    const material = new BatchedEdgesMaterial();
    renderHook(() => useEdgeFocus(material));
    expect(material.uniforms.focusDim.value).toBe(0);

    act(() => useOntologyPreviewStore.getState().setPreview(["a"], null));
    expect(material.uniforms.focusDim.value).toBe(1);

    act(() => useOntologyPreviewStore.getState().clearPreview());
    expect(material.uniforms.focusDim.value).toBe(0);
  });

  it("also takes a previewed link alone as a focus", () => {
    const material = new BatchedEdgesMaterial();
    renderHook(() => useEdgeFocus(material));
    act(() => useOntologyPreviewStore.getState().setPreview(null, ["e1"]));
    expect(material.uniforms.focusDim.value).toBe(1);
  });

  it("lifts the links of a Group that is pointed at, and drops back when it is let go", () => {
    const material = new BatchedEdgesMaterial();
    renderHook(() => useEdgeFocus(material));

    act(() => publishEdgeFocus(new Set([3])));
    expect(material.uniforms.focusDim.value).toBe(1);
    expect(material.uniforms.groupFocus.value).toBe(1);

    act(() => publishEdgeFocus(null));
    expect(material.uniforms.focusDim.value).toBe(0);
    expect(material.uniforms.groupFocus.value).toBe(0);
  });

  it("starts from what is already focused", () => {
    useOntologyPreviewStore.getState().setPreview(["a"], null);
    const material = new BatchedEdgesMaterial();
    renderHook(() => useEdgeFocus(material));
    expect(material.uniforms.focusDim.value).toBe(1);
  });

  it("fades the links off a selection the way a path does, and drops back when it is cleared", () => {
    const material = new BatchedEdgesMaterial();
    renderHook(() => useEdgeFocus(material));
    expect(material.uniforms.pathFocus.value).toBe(0);

    act(() => useSelectionStore.getState().applyNodes(new Set(["a"])));
    expect(material.uniforms.pathFocus.value).toBe(1);

    act(() => useSelectionStore.getState().clear("all"));
    expect(material.uniforms.pathFocus.value).toBe(0);
  });
});
