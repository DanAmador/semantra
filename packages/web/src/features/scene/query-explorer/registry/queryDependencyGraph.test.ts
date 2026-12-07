import { describe, expect, it } from "vitest";

import { buildQueryDependencyGraph } from "./queryDependencyGraph";
import type { QueryListItem } from "./useQueryRegistry";

const item = (overrides: Partial<QueryListItem> & Pick<QueryListItem, "id">): QueryListItem => ({
  type: "named",
  badge: "pipeline",
  label: overrides.id,
  summary: "",
  status: "idle",
  count: 0,
  nodeIds: [],
  enabled: true,
  canToggleEnabled: false,
  system: false,
  parentIds: [],
  ...overrides,
} as QueryListItem);

describe("buildQueryDependencyGraph", () => {
  it("returns stable logical rows and direct typed dependencies only", () => {
    const graph = buildQueryDependencyGraph([
      item({ id: "base" }),
      item({ id: "folder", badge: "compound" }),
      item({ id: "child", parentIds: ["folder", "base"] }),
      item({ id: "child", type: "appearance", badge: "highlight" }),
    ]);

    expect(graph.nodes.map((node) => node.id)).toEqual(["base", "folder", "child"]);
    expect(graph.nodes[2]?.queryFolderId).toBe("folder");
    expect(graph.edges).toEqual([
      { fromId: "folder", toId: "child", kind: "compound" },
      { fromId: "base", toId: "child", kind: "reference" },
      { fromId: "child", toId: "child", kind: "action" },
    ]);
  });

  it("preserves cycles as direct edges without changing node order", () => {
    const graph = buildQueryDependencyGraph([
      item({ id: "a", parentIds: ["b"] }),
      item({ id: "b", parentIds: ["a"] }),
    ]);

    expect(graph.nodes.map((node) => node.id)).toEqual(["a", "b"]);
    expect(graph.edges).toEqual([
      { fromId: "b", toId: "a", kind: "reference" },
      { fromId: "a", toId: "b", kind: "reference" },
    ]);
  });

  it("keeps system rows in the pure projection and omits non-query edges", () => {
    const graph = buildQueryDependencyGraph([
      item({ id: "system", system: true }),
      item({ id: "query", parentIds: ["missing"] }),
    ]);

    expect(graph.nodes.map((node) => node.id)).toEqual(["system", "query"]);
    expect(graph.edges).toEqual([]);
  });
});
