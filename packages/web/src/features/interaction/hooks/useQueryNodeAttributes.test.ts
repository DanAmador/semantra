// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, beforeEach } from "vitest";

import { useQueryNodeAttributes } from "./useQueryNodeAttributes";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

describe("useQueryNodeAttributes", () => {
  let brainInstance: ReturnType<typeof createGraphologyBrain>;

  beforeEach(() => {
    useNamedQueryStore.setState({ queries: [] });
    brainInstance = createGraphologyBrain();
    useGraphStore.setState({ brain: brainInstance });

    brainInstance.mutate.addNode("node-1", { id: "node-1", label: "Node 1", type: "Entity" });
    brainInstance.mutate.addNode("node-2", { id: "node-2", label: "Node 2", type: "Entity" });
  });

  it("evaluates isPinned correctly and mints/removes a durable pin query", () => {
    const { result } = renderHook(() => useQueryNodeAttributes(["node-1", "node-2"]));

    // Initially unpinned
    expect(result.current.isPinned).toBe(false);

    // Toggle Pin (mints a pin query; derivation owns the graph attribute).
    act(() => {
      result.current.togglePin();
    });

    expect(result.current.isPinned).toBe(true);
    expect(useNamedQueryStore.getState().queries.some((query) => query.action === "pin")).toBe(true);

    // Toggle again (unpins them)
    act(() => {
      result.current.togglePin();
    });

    expect(result.current.isPinned).toBe(false);
    expect(useNamedQueryStore.getState().queries.some((query) => query.action === "pin")).toBe(false);
  });

  it("does not treat direct graph attributes as pin authority", () => {
    const { result } = renderHook(() => useQueryNodeAttributes(["node-1"]));

    expect(result.current.isPinned).toBe(false);

    // A legacy attribute write cannot create a pin; only a NamedQuery can.
    act(() => {
      brainInstance.updateNodeAttributes("node-1", { isPinned: true });
    });

    expect(result.current.isPinned).toBe(false);
  });
});
