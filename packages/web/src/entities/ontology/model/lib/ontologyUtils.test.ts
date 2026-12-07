import { afterEach, describe, expect, it, vi } from "vitest";

import { applyOntologyToolbarModes, labelFromUri } from "./ontologyUtils";

import { useOntologyQueryStore, selectInactiveNodeKinds, selectInactiveLinkKinds } from "@/entities/ontology/store/ontologyQueryStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

const resetOntologyQueryState = () => {
  useOntologyQueryStore.setState({
    searchCategories: { node: true, link: true },
    searchEntities: true,
  });
  useNamedQueryStore.getState().clear();
};

describe("labelFromUri", () => {
  it("returns the last hash/slash segment", () => {
    expect(labelFromUri("http://example.org/ns#MyClass")).toBe("MyClass");
    expect(labelFromUri("http://example.org/ns/MyOtherClass")).toBe("MyOtherClass");
  });

  it("returns '' for empty/undefined input", () => {
    expect(labelFromUri(undefined)).toBe("");
    expect(labelFromUri("")).toBe("");
  });

  it("defaults the all-separator fallback to the uri, but honors an explicit fallback", () => {
    expect(labelFromUri("###")).toBe("###");
    expect(labelFromUri("###", "")).toBe("");
  });
});

describe("applyOntologyToolbarModes", () => {
  afterEach(() => {
    resetOntologyQueryState();
    vi.restoreAllMocks();
  });

  it("toggles node activation without mutating node panel visibility", () => {
    useOntologyQueryStore.setState({
      searchCategories: { node: false, link: true },
    });

    applyOntologyToolbarModes({
      value: [],
      isAnyNodeActive: true,
      isAnyLinkActive: true,
      nodeKinds: ["Person", "Company"],
      linkKinds: ["RELATES_TO"],
      setAllNodeKindsActive: useOntologyQueryStore.getState().setAllNodeKindsActive,
      setAllLinkKindsActive: useOntologyQueryStore.getState().setAllLinkKindsActive,
    });

    const queries = useNamedQueryStore.getState().queries;
    expect(selectInactiveNodeKinds(queries)).toEqual(new Set(["Person", "Company"]));
    expect(useOntologyQueryStore.getState().searchCategories.node).toBe(false);
  });

  it("projects the inactive node kinds from the query set", () => {
    // Referential stability across renders is now `useQueryProjection`'s job (it
    // memoizes on the queries array), so the selector is a plain pure function:
    // same content, equal value.
    applyOntologyToolbarModes({
      value: [],
      isAnyNodeActive: true,
      isAnyLinkActive: true,
      nodeKinds: ["Person"],
      linkKinds: [],
      setAllNodeKindsActive: useOntologyQueryStore.getState().setAllNodeKindsActive,
      setAllLinkKindsActive: useOntologyQueryStore.getState().setAllLinkKindsActive,
    });

    const queries = useNamedQueryStore.getState().queries;
    expect(selectInactiveNodeKinds(queries)).toStrictEqual(new Set(["Person"]));
  });

  it("toggles link activation without mutating link panel visibility", () => {
    useOntologyQueryStore.setState({
      searchCategories: { node: true, link: false },
    });

    applyOntologyToolbarModes({
      value: ["node"],
      isAnyNodeActive: true,
      isAnyLinkActive: true,
      nodeKinds: ["Person"],
      linkKinds: ["RELATES_TO", "DEPENDS_ON"],
      setAllNodeKindsActive: useOntologyQueryStore.getState().setAllNodeKindsActive,
      setAllLinkKindsActive: useOntologyQueryStore.getState().setAllLinkKindsActive,
    });

    const queries = useNamedQueryStore.getState().queries;
    expect(selectInactiveLinkKinds(queries)).toEqual(
      new Set(["RELATES_TO", "DEPENDS_ON"])
    );
    expect(useOntologyQueryStore.getState().searchCategories.link).toBe(false);
  });

  it("ignores unsupported toolbar modes such as entity", () => {
    const setAllNodeKindsActive = vi.fn();
    const setAllLinkKindsActive = vi.fn();

    applyOntologyToolbarModes({
      value: ["entity"],
      isAnyNodeActive: false,
      isAnyLinkActive: false,
      nodeKinds: ["Person"],
      linkKinds: ["RELATES_TO"],
      setAllNodeKindsActive,
      setAllLinkKindsActive,
    });

    expect(setAllNodeKindsActive).not.toHaveBeenCalled();
    expect(setAllLinkKindsActive).not.toHaveBeenCalled();
  });
});
