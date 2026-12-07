import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { hydrateWorkspace, type WorkspaceDocV1 } from "@/entities/workspace/workspaceDoc";
import { selectRestorableQueries } from "@/features/scene/query-explorer/restoreQueries";

const doc = JSON.parse(
  readFileSync(
    new URL("./__fixtures__/importedWorkspace.fixture.json", import.meta.url),
    "utf8"
  )
) as WorkspaceDocV1;

// Reproduces the real import: if hydrateWorkspace throws, the import handler's
// `.then(runSceneRestore)` never fires and every query sits idle despite showing in the hierarchy.
describe("imported workspace hydrate (real doc)", () => {
  it("hydrates without throwing", async () => {
    await expect(hydrateWorkspace(doc)).resolves.toBeUndefined();
  });

  it("leaves all 6 queries in the store and restorable", async () => {
    await hydrateWorkspace(doc);
    const queries = useNamedQueryStore.getState().queries;
    expect(queries).toHaveLength(6);
    expect(selectRestorableQueries(queries)).toHaveLength(6);
  });
});
