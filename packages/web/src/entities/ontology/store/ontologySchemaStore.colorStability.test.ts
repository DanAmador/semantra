import { beforeEach, describe, expect, it } from "vitest";

import { useOntologySchemaStore } from "./ontologySchemaStore";

describe("ontologySchemaStore type-color stability", () => {
  beforeEach(() => {
    useOntologySchemaStore.getState().clearOntology();
  });

  it("keeps existing type colors unchanged when new tags are added", () => {
    const store = useOntologySchemaStore.getState();

    store.setNodeTags(["Person", "City"]);
    const before = { ...useOntologySchemaStore.getState().nodeColorMap };
    expect(Object.keys(before)).toEqual(expect.arrayContaining(["Person", "City"]));

    // Simulate a graph expansion that discovers more node kinds.
    store.setNodeTags(["Person", "City", "Award", "Movie", "Country"]);
    const after = useOntologySchemaStore.getState().nodeColorMap;

    // Previously-seen types must retain their exact color.
    expect(after.Person).toBe(before.Person);
    expect(after.City).toBe(before.City);
    // New types get their own assignment.
    expect(after.Award).toBeDefined();
    expect(after.Movie).toBeDefined();
    expect(after.Country).toBeDefined();
  });

  it("stays stable when a single tag is appended incrementally", () => {
    const store = useOntologySchemaStore.getState();
    store.setNodeTags(["A", "B", "C"]);
    const before = { ...useOntologySchemaStore.getState().nodeColorMap };

    store.addNodeTag("D");
    const after = useOntologySchemaStore.getState().nodeColorMap;

    expect(after.A).toBe(before.A);
    expect(after.B).toBe(before.B);
    expect(after.C).toBe(before.C);
    expect(after.D).toBeDefined();
  });

  it("does not emit a new nodeColorMap reference when nothing changed", () => {
    const store = useOntologySchemaStore.getState();
    store.setNodeTags(["X", "Y"]);
    const ref = useOntologySchemaStore.getState().nodeColorMap;

    // Re-asserting the same tags must be a no-op for the color map.
    store.generateNodeColorPalette();
    expect(useOntologySchemaStore.getState().nodeColorMap).toBe(ref);
  });
});
