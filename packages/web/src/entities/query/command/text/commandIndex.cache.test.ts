import { describe, expect, it } from "vitest";

import { buildCommandDocuments } from "./commandIndex";
import { parseCommandText } from "./parseCommandText";
import type { CommandEntity, QueryTextContext } from "./queryTextTypes";

/**
 * Selecting nodes must NOT rebuild the command index: `buildCommandDocuments` must return the
 * same docs array across a selection-only change so the downstream Fuse cache is reused, while
 * still invalidating when a real index input (kinds, edge types, sources) changes.
 */

const entitiesOf = (ids: string[]): CommandEntity[] =>
  ids.map((id) => ({ id, label: id.toUpperCase(), type: "Person" }));

const ctx = (over: Partial<QueryTextContext>): QueryTextContext => ({
  knownKinds: ["Person", "Document"],
  knownEdgeTypes: ["mentions"],
  entities: entitiesOf(["n1", "n2", "n3"]),
  dataSources: [],
  selectedNodeIds: [],
  selectedEdgeKeys: [],
  namedQueries: [],
  ...over,
});

describe("buildCommandDocuments selection stability (B8)", () => {
  it("returns the SAME docs array across a selection-only context change", () => {
    // Same entities reference (as the composer's useMemo keeps it), different
    // selection — the only thing that changed.
    const entities = entitiesOf(["n1", "n2", "n3"]);
    const a = ctx({ entities, selectedNodeIds: [] });
    const b = ctx({ entities, selectedNodeIds: ["n1", "n2"] });

    expect(buildCommandDocuments(a)).toBe(buildCommandDocuments(b));
  });

  it("invalidates when known kinds change", () => {
    const entities = entitiesOf(["n1"]);
    const a = ctx({ entities, knownKinds: ["Person"] });
    const b = ctx({ entities, knownKinds: ["Person", "City"] });

    expect(buildCommandDocuments(a)).not.toBe(buildCommandDocuments(b));
    expect(buildCommandDocuments(b).some((d) => d.nodeKind === "City")).toBe(true);
  });

  it("invalidates when named queries change (new @handle must appear)", () => {
    const entities = entitiesOf(["n1"]);
    const a = ctx({ entities, namedQueries: [] });
    const b = ctx({
      entities,
      namedQueries: [{ handle: "ada", id: "q-ada", resultId: "named:q-ada" }],
    });

    expect(buildCommandDocuments(a)).not.toBe(buildCommandDocuments(b));
    expect(buildCommandDocuments(b).some((d) => d.value === "@ada")).toBe(true);
  });

  it("resolves `selected` to the live selection even when docs are cached", () => {
    const entities = entitiesOf(["n1", "n2", "n3"]);
    // Prime the cache with an empty selection, then parse with a real one.
    buildCommandDocuments(ctx({ entities, selectedNodeIds: [] }));

    const [candidate] = parseCommandText(
      "select selected",
      ctx({ entities, selectedNodeIds: ["n2", "n3"] })
    );
    const apply = candidate?.commands.find(
      (c) => c.family === "traversal" && c.kind === "applyEffect"
    );
    expect(apply && apply.family === "traversal" && apply.kind === "applyEffect" && apply.source).toEqual(
      { kind: "byId", ids: ["n2", "n3"] }
    );
  });
});
