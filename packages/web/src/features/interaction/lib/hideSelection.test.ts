import { afterEach, describe, expect, it } from "vitest";

import { hideSelectedNodes } from "./hideSelection";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

afterEach(() => {
  useNamedQueryStore.getState().clear();
});

describe("hideSelectedNodes", () => {
  it("mints a user-authored, enabled hide query over the given ids", () => {
    hideSelectedNodes(["b", "a"]);

    const queries = useNamedQueryStore.getState().queries;
    expect(queries).toHaveLength(1);
    const query = queries[0]!;
    expect(query.origin).toBe("user");
    expect(query.action).toBe("hide");
    expect(query.target).toBe("nodes");
    expect(query.enabled).toBe(true);
    expect(query.producer).toMatchObject({
      kind: "pipeline",
      source: { kind: "byId", ids: ["a", "b"] },
    });
  });

  it("does nothing for an empty selection", () => {
    hideSelectedNodes([]);
    expect(useNamedQueryStore.getState().queries).toHaveLength(0);
  });

  it("mints a separate query each time, never merging with a prior hide", () => {
    hideSelectedNodes(["a"]);
    hideSelectedNodes(["b"]);

    const queries = useNamedQueryStore.getState().queries;
    expect(queries).toHaveLength(2);
    expect(queries.every((q) => q.action === "hide")).toBe(true);
  });

  it("dedupes and sorts the ids it stores", () => {
    hideSelectedNodes(["c", "a", "a", "b"]);
    const query = useNamedQueryStore.getState().queries[0]!;
    expect(query.producer.kind === "pipeline" && query.producer.source.kind === "byId"
      ? query.producer.source.ids
      : null
    ).toEqual(["a", "b", "c"]);
  });
});
