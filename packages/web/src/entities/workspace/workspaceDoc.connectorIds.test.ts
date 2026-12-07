import { beforeEach, describe, expect, it } from "vitest";

import {
  hydratedDatasetsWithUnknownConnector,
  hydrateWorkspace,
  serializeWorkspace,
  takeUnnamedDatasetsWithUnknownConnector,
  type WorkspaceDocV1,
} from "./workspaceDoc";

// Boot-time registration, as main.tsx does it.
import "@/entities/query/lib/connectors";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

const doc = (sources: WorkspaceDocV1["sources"]): WorkspaceDocV1 => ({ version: 1, sources, namedQueries: [] });

beforeEach(() => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
});

describe("workspace source bindings keep their connector", () => {
  it("serializes each binding under its own connector id", () => {
    const store = useSceneDataSourceStore.getState();
    store.attachSource("demo-wikidata", "Wikidata", "wikidata");
    store.attachSource("imported-sample-abc123", "sample", "imported");
    expect(serializeWorkspace().sources.map((s) => [s.sourceId, s.connectorId])).toEqual([
      ["demo-wikidata", "wikidata"],
      ["imported-sample-abc123", "imported"],
    ]);
  });

  it('names a Wikidata binding without a name "Wikidata" (#88, one Wikidata)', () => {
    useSceneDataSourceStore.getState().attachSource("demo-wikidata", "", "wikidata");
    expect(serializeWorkspace().sources).toEqual([
      { sourceId: "demo-wikidata", connectorId: "wikidata", displayName: "Wikidata", ref: { sourceId: "demo-wikidata" } },
    ]);
  });

  it('reads the old default name, or none, as "Wikidata" on hydrate, under the same id; a chosen name stays', async () => {
    await hydrateWorkspace(
      doc([
        { sourceId: "demo-wikidata", connectorId: "wikidata", displayName: "Wikidata Explorer", ref: { sourceId: "demo-wikidata" } },
        { sourceId: "wd-2", connectorId: "wikidata", displayName: "", ref: { sourceId: "wd-2" } },
        { sourceId: "wd-3", connectorId: "wikidata", displayName: "Painters", ref: { sourceId: "wd-3" } },
      ]),
    );
    const attached = useSceneDataSourceStore.getState().attachedSources;
    expect([...attached.values()].map((source) => [source.sourceId, source.sourceName])).toEqual([
      ["demo-wikidata", "Wikidata"],
      ["wd-2", "Wikidata"],
      ["wd-3", "Painters"],
    ]);
  });

  it("hydrates each binding under its saved connector id", async () => {
    await hydrateWorkspace(
      doc([
        { sourceId: "demo-wikidata", connectorId: "wikidata", displayName: "Wikidata", ref: { sourceId: "demo-wikidata" } },
        { sourceId: "imported-sample-abc123", connectorId: "imported", displayName: "sample", ref: { sourceId: "imported-sample-abc123" } },
      ]),
    );
    const attached = useSceneDataSourceStore.getState().attachedSources;
    expect(attached.get("imported-sample-abc123")?.connectorId).toBe("imported");
    expect(attached.get("demo-wikidata")?.connectorId).toBe("wikidata");
  });

  // #171 Q2: no connector is guessed at. A retired one (here "retired"; TrustGraph's id is a live connector again) is dropped, and named once.
  it("drops a binding whose connector this build does not register, and names it once", async () => {
    await hydrateWorkspace(
      doc([
        { sourceId: "demo-wikidata", connectorId: "wikidata", displayName: "Wikidata", ref: { sourceId: "demo-wikidata" } },
        { sourceId: "tg-1", connectorId: "retired" as never, displayName: "Atlas", ref: { sourceId: "tg-1" } },
      ]),
    );
    expect([...useSceneDataSourceStore.getState().attachedSources.keys()]).toEqual(["demo-wikidata"]);
    expect(hydratedDatasetsWithUnknownConnector()).toEqual([{ sourceId: "tg-1", sourceName: "Atlas" }]);
    expect(takeUnnamedDatasetsWithUnknownConnector()).toEqual([{ sourceId: "tg-1", sourceName: "Atlas" }]);
    expect(takeUnnamedDatasetsWithUnknownConnector()).toEqual([]);
    // Still known after it was named: the restore keeps not running its Queries.
    expect(hydratedDatasetsWithUnknownConnector()).toEqual([{ sourceId: "tg-1", sourceName: "Atlas" }]);
  });

  // #171 Q3: its Queries stay saved, and a Dataset only a Query names is named too.
  it("keeps the Queries of such a Dataset saved, and names a Dataset only a Query names", async () => {
    await hydrateWorkspace({
      version: 1,
      sources: [],
      namedQueries: [
        {
          id: "load-all:tg-2",
          handle: "loadall_tg2",
          label: "Load All: Notes",
          origin: "system",
          producer: {
            kind: "remote",
            plan: { kind: "remote", connectorId: "retired" as never, sourceId: "tg-2", sourceName: "Notes", operation: { kind: "load" } },
          },
        },
      ],
    });
    expect(useNamedQueryStore.getState().queries.map((query) => query.id)).toEqual(["load-all:tg-2"]);
    expect(hydratedDatasetsWithUnknownConnector()).toEqual([{ sourceId: "tg-2", sourceName: "Notes" }]);
  });
});
