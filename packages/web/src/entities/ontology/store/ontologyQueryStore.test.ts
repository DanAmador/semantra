import { beforeEach, describe, expect, it } from "vitest";

import { selectInactiveNodeKinds, useOntologyQueryStore } from "./ontologyQueryStore";

import { foldGroupingKind, groupFoldQueryId } from "@/entities/query/command/groupFold";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

describe("ontologyQueryStore edge visibility", () => {
  beforeEach(() => {
    useNamedQueryStore.setState({ queries: [], status: {} });
  });

  it("manages edge kind activity by upserting/removing edge-hide system queries", () => {
    const ontStore = useOntologyQueryStore.getState();

    // Initially active by default
    expect(ontStore.isLinkKindActive("knows")).toBe(true);

    // Deactivating "knows" should insert "edge-hide:knows"
    ontStore.setLinkKindActive("knows", false);
    expect(ontStore.isLinkKindActive("knows")).toBe(false);

    const query = useNamedQueryStore.getState().queries.find((q) => q.id === "edge-hide:knows");
    expect(query).toBeDefined();
    expect(query?.action).toBe("hide");
    expect(query?.target).toBe("edges");
    expect(query?.producer.kind).toBe("pipeline");
    if (query?.producer.kind === "pipeline") {
      expect(query.producer.source).toEqual({ kind: "byEdge", edgeType: "knows" });
    }

    // Activating "knows" should remove "edge-hide:knows"
    ontStore.setLinkKindActive("knows", true);
    expect(ontStore.isLinkKindActive("knows")).toBe(true);
    expect(useNamedQueryStore.getState().queries.some((q) => q.id === "edge-hide:knows")).toBe(false);
  });

  it("toggles edge kind activity", () => {
    const ontStore = useOntologyQueryStore.getState();

    // Toggle false -> inserts query
    ontStore.toggleLinkKind("knows");
    expect(ontStore.isLinkKindActive("knows")).toBe(false);

    // Toggle true -> removes query
    ontStore.toggleLinkKind("knows");
    expect(ontStore.isLinkKindActive("knows")).toBe(true);
  });
});

describe("ontologyQueryStore and a folded kind (a big CAD model's parts)", () => {
  beforeEach(() => {
    useNamedQueryStore.setState({ queries: [], status: {} });
  });

  it("the Filters see a folded kind as hidden, and showing it there switches the fold off", () => {
    foldGroupingKind("grouping:cad", "Part");
    expect(selectInactiveNodeKinds(useNamedQueryStore.getState().queries).has("Part")).toBe(true);

    useOntologyQueryStore.getState().setNodeKindActive("Part", true);

    expect(selectInactiveNodeKinds(useNamedQueryStore.getState().queries).has("Part")).toBe(false);
    expect(useNamedQueryStore.getState().queries.find((query) => query.id === groupFoldQueryId("grouping:cad"))).toMatchObject({
      enabled: false,
    });
  });
});
