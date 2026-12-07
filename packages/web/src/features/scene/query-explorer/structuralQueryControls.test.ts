import { beforeEach, describe, expect, it, vi } from "vitest";

import { removeStructuralQuery, setStructuralEnabled } from "./structuralQueryControls";

import { useGraphStore } from "@/entities/brain/store/graphStore";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import {
  LOOKUP_LIMIT_DEFAULT,
  type RemoteQueryPlan,
} from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";

/** A wikidata lookup plan: `depth: 0` fetches the seed entity itself, `depth: 1` fetches its neighbours. */
const lookupPlan = (
  sourceId: string,
  entity: { id: string; label: string },
  depth: 0 | 1 = 0
): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "wikidata",
  sourceId,
  sourceName: "Wikidata",
  operation: {
    kind: "lookup",
    entity,
    depth,
    direction: "both",
    limit: LOOKUP_LIMIT_DEFAULT,
  },
});

// Pins the two despawn shapes: a single remote query's `status.materializations`, and a
// compound's per-child despawn (children materialize under their own ids, not the parent's).
describe("structuralQueryControls — despawn", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
  });

  it("despawns a single remote query via its own status.materializations (regression pin)", () => {
    const nq: NamedQuery = {
      id: "q-seed",
      handle: "seed1",
      producer: { kind: "remote", plan: lookupPlan("src-seed", { id: "Q1", label: "Foo" }) },
    };
    useNamedQueryStore.getState().upsert(nq);
    useNamedQueryStore.getState().setStatus("seed1", {
      state: "done",
      enabled: true,
      materializations: [
        { sourceId: "src-seed", payload: { nodes: [], links: [] } as never },
      ],
    });

    const despawnSpy = vi.spyOn(
      useSceneDataSourceStore.getState(),
      "despawnSubgraph",
    );

    removeStructuralQuery("q-seed");

    expect(despawnSpy).toHaveBeenCalledTimes(1);
    expect(despawnSpy).toHaveBeenCalledWith("src-seed", "q-seed");
    expect(
      useNamedQueryStore.getState().queries.find((q) => q.id === "q-seed"),
    ).toBeUndefined();

    despawnSpy.mockRestore();
  });

  it("despawns each child's subgraph for a compound producer (QA10 `<entity> +N`)", () => {
    const seedChild: NamedQuery = {
      id: "wikidata:seed:Q1",
      handle: "wikidataseedq1",
      label: "Seed: Foo",
      origin: "user",
      producer: {
        kind: "remote",
        plan: lookupPlan("src-child-seed", { id: "Q1", label: "Foo" }, 0),
      },
    };
    const expandChild: NamedQuery = {
      id: "wikidata:expand:Q1",
      handle: "wikidataexpandq1",
      label: "Expand: Foo",
      origin: "user",
      producer: {
        kind: "remote",
        plan: lookupPlan("src-child-expand", { id: "Q1", label: "Foo" }, 1),
      },
    };
    const compound: NamedQuery = {
      id: "q-compound",
      handle: "compound1",
      producer: {
        kind: "compound",
        op: "union",
        children: [seedChild, expandChild],
      },
    };
    useNamedQueryStore.getState().upsert(compound);
    // Parent status: `done`/`enabled`, but NO materializations — mirrors
    // runNamedQuery's actual compound handling (it never sets materializations
    // on the parent's own status entry).
    useNamedQueryStore.getState().setStatus("compound1", {
      state: "done",
      enabled: true,
      count: 2,
    });

    const despawnSpy = vi.spyOn(
      useSceneDataSourceStore.getState(),
      "despawnSubgraph",
    );

    removeStructuralQuery("q-compound");

    expect(despawnSpy).toHaveBeenCalledTimes(2);
    expect(despawnSpy).toHaveBeenCalledWith("src-child-seed", seedChild.id);
    expect(despawnSpy).toHaveBeenCalledWith("src-child-expand", expandChild.id);
    expect(
      useNamedQueryStore.getState().queries.find((q) => q.id === "q-compound"),
    ).toBeUndefined();

    despawnSpy.mockRestore();
  });

  it("preserves a standalone seed when deleting a legacy expansion that reused its child id", () => {
    const seed: NamedQuery = {
      id: "wikidata:seed:Q1", handle: "standaloneseed",
      producer: { kind: "remote", plan: lookupPlan("src", { id: "Q1", label: "Foo" }, 0) },
    };
    const legacySeedChild: NamedQuery = {
      id: seed.id, handle: "wikidataseedq1",
      producer: { kind: "remote", plan: lookupPlan("src", { id: "Q1", label: "Foo" }, 0) },
    };
    const expandChild: NamedQuery = {
      id: "wikidata:expand:Q1", handle: "wikidataexpandq1",
      producer: { kind: "remote", plan: lookupPlan("src", { id: "Q1", label: "Foo" }, 1) },
    };
    const compound: NamedQuery = {
      id: "legacy-expand", handle: "legacyexpand",
      producer: { kind: "compound", op: "union", children: [legacySeedChild, expandChild] },
    };
    useNamedQueryStore.getState().setAll([seed, compound]);
    useNamedQueryStore.getState().setStatus(compound.handle, { enabled: true });
    const despawnSpy = vi.spyOn(useSceneDataSourceStore.getState(), "despawnSubgraph");

    removeStructuralQuery(compound.id);

    expect(despawnSpy).toHaveBeenCalledWith("src", expandChild.id);
    expect(despawnSpy).not.toHaveBeenCalledWith("src", legacySeedChild.id);
    expect(useNamedQueryStore.getState().queries).toEqual([seed]);
    despawnSpy.mockRestore();
  });

  it("falls back to a child's OWN status.materializations when its producer has no bound sourceId", () => {
    // A compound child authored as a non-remote producer carries no plan (and so
    // no `sourceId`) to despawn from. The child's own status entry — set when IT
    // materialized, keyed by its own handle — is the fallback.
    const seedChild: NamedQuery = {
      id: "wikidata:seed:Q2",
      handle: "wikidataseedq2",
      producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
    };
    const compound: NamedQuery = {
      id: "q-compound-2",
      handle: "compound2",
      producer: {
        kind: "compound",
        op: "union",
        children: [seedChild],
      },
    };
    useNamedQueryStore.getState().upsert(compound);
    useNamedQueryStore.getState().setStatus("compound2", {
      state: "done",
      enabled: true,
    });
    useNamedQueryStore.getState().setStatus("wikidataseedq2", {
      state: "done",
      materializations: [
        { sourceId: "src-fallback", payload: { nodes: [], links: [] } as never },
      ],
    });

    const despawnSpy = vi.spyOn(
      useSceneDataSourceStore.getState(),
      "despawnSubgraph",
    );

    removeStructuralQuery("q-compound-2");

    expect(despawnSpy).toHaveBeenCalledTimes(1);
    expect(despawnSpy).toHaveBeenCalledWith("src-fallback", seedChild.id);

    despawnSpy.mockRestore();
  });

  it("despawns from the durable producer plan's source when reload has no run status", async () => {
    const nq: NamedQuery = {
      id: "q-restored-seed",
      handle: "restoredseed",
      enabled: true,
      producer: {
        kind: "remote",
        plan: lookupPlan("src-restored-seed", { id: "Q1", label: "Foo" }, 0),
      },
    };
    useNamedQueryStore.getState().upsert(nq);
    const despawnSpy = vi.spyOn(
      useSceneDataSourceStore.getState(),
      "despawnSubgraph",
    );

    await setStructuralEnabled(nq.id, false);

    expect(despawnSpy).toHaveBeenCalledWith("src-restored-seed", nq.id);
    expect(useNamedQueryStore.getState().queries[0]?.enabled).toBe(false);
    despawnSpy.mockRestore();
  });
});

// Repro: after a workspace restore, children respawn under their own handles but nothing
// recomputed the compound parent's `status.count`, rendering "0n" despite real materializations.
describe("structuralQueryControls — compound respawn count integrity (PQ5)", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    queryResultRegistry.clear();
  });

  const seedChild: NamedQuery = {
    id: "wikidata:seed:Q1",
    handle: "wikidataseedq1",
    label: "Seed: Foo",
    origin: "user",
    producer: {
      kind: "remote",
      plan: lookupPlan("src-child-seed", { id: "Q1", label: "Foo" }, 0),
    },
  };
  const expandChild: NamedQuery = {
    id: "wikidata:expand:Q1",
    handle: "wikidataexpandq1",
    label: "Expand: Foo",
    origin: "user",
    producer: {
      kind: "remote",
      plan: lookupPlan("src-child-expand", { id: "Q1", label: "Foo" }, 1),
    },
  };
  const compound: NamedQuery = {
    id: "q-compound",
    handle: "compound1",
    producer: {
      kind: "compound",
      op: "union",
      children: [seedChild, expandChild],
    },
  };

  it("recomputes an expansion parent's status.count from its expand leaf on restore", async () => {
    useNamedQueryStore.getState().upsert(compound);
    // Parent status carries no materializations of its own — mirrors the
    // restored (hydrated) state where `status.count` is stale/absent.
    useNamedQueryStore.getState().setStatus("compound1", {
      state: "done",
      enabled: true,
    });

    // Each child independently holds its own materialization + registered result set.
    // The seed is a prerequisite and must not count toward the Expand row; its 39 neighbour nodes are the visible result.
    const seedNodeIds = new Set(Array.from({ length: 40 }, (_, i) => `n${i}`));
    const expandNodeIds = new Set(
      Array.from({ length: 39 }, (_, i) => `n${i + 38}`) // overlaps n38, n39
    );
    const seedPayload = { nodes: [], links: [] } as never;
    const expandPayload = { nodes: [], links: [] } as never;
    useNamedQueryStore.getState().setStatus(seedChild.handle, {
      state: "done",
      materializations: [{ sourceId: "src-child-seed", payload: seedPayload }],
    });
    useNamedQueryStore.getState().setStatus(expandChild.handle, {
      state: "done",
      materializations: [
        { sourceId: "src-child-expand", payload: expandPayload },
      ],
    });
    queryResultRegistry.register({
      kind: "materialization",
      resultId: resultIdForNamedQuery(seedChild),
      sourceId: "src-child-seed",
      materializationId: seedChild.id,
      nodeIds: seedNodeIds,
    });
    queryResultRegistry.register({
      kind: "materialization",
      resultId: resultIdForNamedQuery(expandChild),
      sourceId: "src-child-expand",
      materializationId: expandChild.id,
      nodeIds: expandNodeIds,
    });
    expect(new Set([...seedNodeIds, ...expandNodeIds]).size).toBe(77);

    // The restore-flow respawn seam: toggling the parent back on.
    await setStructuralEnabled("q-compound", true);

    expect(useNamedQueryStore.getState().status.compound1?.count).toBe(
      expandNodeIds.size
    );
  });
});

describe("structuralQueryControls — overlapping topology", () => {
  beforeEach(() => {
    useSceneDataSourceStore.getState().clearAll();
    useNamedQueryStore.getState().clear();
  });

  it("does not disconnect an enabled expand when its overlapping seed is toggled", async () => {
    const sourceId = "source-topology";
    const seed: NamedQuery = {
      id: "wikidata:seed:bread",
      handle: "seedbread",
      enabled: true,
      producer: {
        kind: "remote",
        plan: lookupPlan(sourceId, { id: "Q7802", label: "Bread" }, 0),
      },
    };
    useNamedQueryStore.getState().upsert(seed);
    useSceneDataSourceStore.getState().attachSource(sourceId, "Wikidata", "wikidata");
    await useSceneDataSourceStore.getState().spawnSubgraph(sourceId, seed.id, {
      nodes: [{ id: "bread", label: "Bread", type: "Food" }],
      links: [],
    });
    await useSceneDataSourceStore.getState().spawnSubgraph(sourceId, "wikidata:expand:bread:d1", {
      nodes: [{ id: "flour", label: "Flour", type: "Food" }],
      links: [{ id: "bread-flour", source: "bread", target: "flour", type: "contains" }],
    });
    useNamedQueryStore.getState().setStatus(seed.handle, {
      state: "done",
      enabled: true,
      materializations: [{ sourceId, payload: { nodes: [{ id: "bread", label: "Bread", type: "Food" }], links: [] } as never }],
    });

    await setStructuralEnabled(seed.id, false);
    expect(useGraphStore.getState().brain.graph.hasEdge("bread-flour")).toBe(true);

    await setStructuralEnabled(seed.id, true);
    expect(useGraphStore.getState().brain.graph.hasEdge("bread-flour")).toBe(true);
    expect(useGraphStore.getState().brain.graph.hasNode("bread")).toBe(true);
  });
});
