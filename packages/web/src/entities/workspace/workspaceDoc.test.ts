import { beforeEach, describe, expect, it } from "vitest";

import {
  hydrateWorkspace,
  parseWorkspaceDocV1,
  serializeWorkspace,
  type WorkspaceDocV1,
} from "./workspaceDoc";

import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
// Boot-time registration, as main.tsx does it: hydrate keeps only bindings whose connector is registered.
import "@/entities/query/lib/connectors";
import { byId } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { selectRestorableQueries } from "@/features/scene/query-explorer/restoreQueries";
import { useLabelStore } from "@/shared/store/labelStore";
import { useProjectionFocusStore } from "@/shared/store/projectionFocusStore";
import { DEFAULT_GROUP_COHESION, useSimulationConfigStore } from "@/shared/store/simulationConfigStore";


const reset = () => {
  useNamedQueryStore.getState().clear();
  useSceneDataSourceStore.getState().clearAll();
};

/** A front-facing user query with appearance action fields. */
const userQuery: NamedQuery = {
  id: "q-user",
  handle: "founders",
  label: "Founders",
  origin: "user",
  producer: {
    kind: "sink",
    text: "founders",
    threshold01: 0.35,
    limit: 50,
    scope: "attached-scene",
  },
  action: "highlight",
  enabled: true,
  params: { color: "#ff0000", mode: "dim", hops: 2 },
};

const loadAllProducer = (sourceId: string, sourceName: string) =>
  ({
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "imported",
      sourceId,
      sourceName,
      operation: { kind: "load" },
    },
  }) as const;

describe("workspaceDoc rejection", () => {
  beforeEach(reset);

  // The unified-query break deliberately kept `version: 1` rather than bumping
  // the schema, so the version field CANNOT distinguish a current doc from one
  // written before the break. Docs persist in localStorage and in share links, so
  // a stale one will arrive. The producer shape is what separates them, and it
  // must be checked before any store is cleared — a returning visitor's workspace
  // is never wiped by a doc we then fail to hydrate.
  it("rejects a doc carrying producers this build cannot run, before clearing stores", async () => {
    useSceneDataSourceStore.getState().attachSource("proj-1", "Project One", "imported");
    const before = useNamedQueryStore.getState().queries;

    await expect(
      hydrateWorkspace({
        version: 1,
        sources: [],
        namedQueries: [
          {
            id: "q-stale",
            handle: "stale",
            label: "Stale",
            origin: "user",
            // The shape a pre-break doc carries. It has no executor now, so
            // hydrating it would half-restore a scene that cannot run.
            producer: { kind: "generator", gen: "semantic", queryText: "founders" },
          },
        ],
      } as unknown)
    ).rejects.toThrow(/Unsupported query producer/);

    expect(useNamedQueryStore.getState().queries).toBe(before);
    expect(useSceneDataSourceStore.getState().attachedSources.size).toBe(1);
  });

  it("rejects an unknown version before clearing stores", async () => {
    useSceneDataSourceStore.getState().attachSource("proj-1", "Project One", "imported");

    await expect(
      hydrateWorkspace({ version: 99, sources: [], namedQueries: [] })
    ).rejects.toThrow("Unsupported workspace document version: 99");

    expect(useSceneDataSourceStore.getState().attachedSources.size).toBe(1);
  });

  it("accepts every producer kind this build can run", async () => {
    await expect(
      hydrateWorkspace({
        version: 1,
        sources: [],
        namedQueries: [
          {
            id: "q-1",
            handle: "a",
            origin: "user",
            producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] },
          },
          { id: "q-2", handle: "b", origin: "user", producer: loadAllProducer("src-1", "Source One") },
          {
            id: "q-3",
            handle: "c",
            origin: "user",
            producer: {
              kind: "sink",
              text: "founders",
              threshold01: 0.35,
              limit: 50,
              scope: "attached-scene",
            },
          },
          {
            id: "q-4",
            handle: "d",
            origin: "user",
            producer: { kind: "compound", op: "union", children: [] },
          },
        ],
      } as unknown)
    ).resolves.toBeUndefined();

    expect(useNamedQueryStore.getState().queries).toHaveLength(4);
  });
});

describe("workspaceDoc", () => {
  beforeEach(reset);

  it("maps the runtime source binding to the connector-shaped doc binding", () => {
    useSceneDataSourceStore.getState().attachSource("proj-1", "Project One", "imported");

    const doc = serializeWorkspace();

    expect(doc.sources).toEqual([
      {
        sourceId: "proj-1",
        connectorId: "imported",
        displayName: "Project One",
        ref: { sourceId: "proj-1" },
      },
    ]);
  });

  it("restores the connector-shaped binding back into the project-centric store", async () => {
    const doc: WorkspaceDocV1 = {
      version: 1,
      sources: [
        {
          sourceId: "proj-9",
          connectorId: "imported",
          displayName: "Project Nine",
          ref: { sourceId: "proj-9" },
        },
      ],
      namedQueries: [],
    };

    await hydrateWorkspace(doc);

    const attached = useSceneDataSourceStore.getState().attachedSources;
    expect(attached.get("proj-9")).toMatchObject({
      sourceId: "proj-9",
      sourceName: "Project Nine",
      connectorId: "imported",
    });
  });

  it("never serializes runtime status or raw graph payloads", () => {
    useNamedQueryStore.getState().setAll([userQuery]);
    // Attach the kind of status that carries a raw graph payload.
    useNamedQueryStore.getState().setStatus(userQuery.handle, {
      state: "done",
      count: 42,
      materializations: [{ sourceId: "proj-1", payload: { nodes: [], edges: [] } as never }],
    });

    const doc = serializeWorkspace();

    expect(doc).not.toHaveProperty("namedQueryStatus");
    expect(JSON.stringify(doc)).not.toContain("materializations");
    expect(JSON.stringify(doc)).not.toContain("payload");
  });

  it("excludes transient and unallowed system queries from the doc, but includes allowed system queries", () => {
    useNamedQueryStore.getState().setAll([
      userQuery,
      {
        id: "kind-hide:Person",
        handle: "kindhideperson",
        origin: "system",
        producer: { kind: "pipeline", source: { kind: "byKind", nodeKind: "Person" }, effectors: [] },
        action: "hide",
      },
      {
        id: "edge-hide:knows",
        handle: "edgehideknows",
        origin: "system",
        producer: { kind: "pipeline", source: { kind: "byEdge", edgeType: "knows" }, effectors: [] },
        action: "hide",
        target: "edges",
      },
      {
        id: "attach:proj-1",
        handle: "attachproj1",
        origin: "system",
        producer: { kind: "pipeline", source: { kind: "byId", ids: [] }, effectors: [] },
      },
      {
        id: "selection:layer-1",
        handle: "selectionlayer1",
        origin: "system",
        producer: { kind: "pipeline", source: { kind: "byId", ids: [] }, effectors: [] },
      },
      {
        id: "load-all:proj-1",
        handle: "loadallproj1",
        origin: "system",
        producer: {
          kind: "remote",
          plan: {
            kind: "remote",
            connectorId: "imported",
            sourceId: "proj-1",
            sourceName: "Project One",
            operation: { kind: "load" },
          },
        },
      },
      {
        id: "hover:preview",
        handle: "hoverpreview",
        transient: true,
        producer: { kind: "pipeline", source: { kind: "byKind", nodeKind: "x" }, effectors: [] },
      },
    ]);

    const doc = serializeWorkspace();

    expect(doc.namedQueries.map((q) => q.id)).toEqual([
      "q-user",
      "kind-hide:Person",
      "edge-hide:knows",
      "attach:proj-1",
      "selection:layer-1",
      // `load-all:` is durable: it re-materializes the source on import. The
      // transient `hover:preview` query is the only one dropped.
      "load-all:proj-1",
    ]);
  });

  it("round-trips a load-all query so an imported workspace can re-materialize its source", async () => {
    useSceneDataSourceStore.getState().attachSource("proj-1", "Project One", "imported");
    useNamedQueryStore.getState().setAll([
      {
        id: "load-all:proj-1",
        handle: "loadallproj1",
        label: "Load All: Project One",
        origin: "system",
        producer: {
          kind: "remote",
          plan: {
            kind: "remote",
            connectorId: "imported",
            sourceId: "proj-1",
            sourceName: "Project One",
            operation: { kind: "load" },
          },
        },
      },
    ]);

    const doc = serializeWorkspace();
    expect(doc.namedQueries.map((q) => q.id)).toContain("load-all:proj-1");

    reset();
    await hydrateWorkspace(doc);

    // SceneRoute keys its restored-load branch off this id prefix; without it the
    // imported scene would stay empty.
    const restored = useNamedQueryStore
      .getState()
      .queries.filter((q) => q.id.startsWith("load-all:"));
    expect(restored).toHaveLength(1);
    expect(restored[0].producer).toMatchObject({
      kind: "remote",
      plan: {
        connectorId: "imported",
        sourceId: "proj-1",
        sourceName: "Project One",
        operation: { kind: "load" },
      },
    });
    // …and it is selected for re-run on mount, which is what re-materializes the
    // source's graph into the imported scene.
    expect(selectRestorableQueries(restored).map((q) => q.id)).toEqual([
      "load-all:proj-1",
    ]);
  });

  it("round-trips a Wikidata source binding and remote lookup expand query without raw payloads", async () => {
    // A real Wikidata source is keyed by a persisted UUID with connectorId
    // "wikidata" — NOT the magic literal "wikidata". Serialize must classify it by
    // connectorId and preserve the UUID, or it gets persisted under another connector
    // and a restored `wikidata:expand` cannot run.
    const WD_UUID = "20c17818-bb71-4cdc-8394-6d38549e9e1b";
    useSceneDataSourceStore
      .getState()
      .attachSource(WD_UUID, "Wikidata", "wikidata");
    // Expand is a serializable `remote` producer (Q5/Q7) — a durable descriptor
    // that re-runs its typed connector plan on restore. It survives
    // serialize→hydrate because its producer shape marks it serializable (N8),
    // not because of any `wikidata:expand:` id-prefix special case (removed).
    useNamedQueryStore.getState().setAll([
      {
        id: "wikidata:expand:Q11622",
        handle: "wikidataexpandq11622",
        label: "Expand Wikidata: Artificial intelligence",
        origin: "user",
        producer: {
          kind: "remote",
          plan: {
            kind: "remote",
            connectorId: "wikidata",
            sourceId: WD_UUID,
            sourceName: "Wikidata",
            operation: {
              kind: "lookup",
              entity: { id: "Q11622", label: "Artificial intelligence" },
              depth: 1,
              direction: "both",
              limit: LOOKUP_LIMIT_DEFAULT,
            },
          },
        },
        resultId: "wikidata:expand:Q11622",
      },
    ]);

    const doc = serializeWorkspace();

    expect(doc.sources).toEqual([
      {
        sourceId: WD_UUID,
        connectorId: "wikidata",
        displayName: "Wikidata",
        ref: { sourceId: WD_UUID },
      },
    ]);
    expect(JSON.stringify(doc)).not.toContain("nodes");
    expect(JSON.stringify(doc)).not.toContain("links");

    reset();
    await hydrateWorkspace(doc);

    expect(useSceneDataSourceStore.getState().attachedSources.get(WD_UUID)).toMatchObject({
      sourceId: WD_UUID,
      sourceName: "Wikidata",
      connectorId: "wikidata",
    });
    expect(useNamedQueryStore.getState().queries.map((q) => q.id)).toContain(
      "wikidata:expand:Q11622"
    );
  });

  it("round-trips a Wikidata remote seed without persisting any raw payload (REQ-003, Q6)", async () => {
    const WD_UUID = "20c17818-bb71-4cdc-8394-6d38549e9e1b";
    // A seed is a depth-0 lookup: the operation always returns its root, so
    // depth 0 is exactly the old `wikidata:seed` and depth 1/2 the old expand.
    const seed: NamedQuery = {
      id: "wikidata:seed:Q42",
      handle: "wikidataseedq42",
      label: "Seed Wikidata: Douglas Adams",
      origin: "user",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: WD_UUID,
          sourceName: "Wikidata",
          operation: {
            kind: "lookup",
            entity: { id: "Q42", label: "Douglas Adams" },
            depth: 0,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
      },
    };
    useNamedQueryStore.getState().setAll([seed]);
    // Even if a run attached a materialized payload to status, it must not leak.
    useNamedQueryStore.getState().setStatus(seed.handle, {
      state: "done",
      count: 1,
      materializations: [
        { sourceId: WD_UUID, payload: { nodes: [{ id: `${WD_UUID}:Q42` }], links: [] } as never },
      ],
    });

    const doc = serializeWorkspace();

    // The seed survives as a durable, re-runnable query definition…
    expect(doc.namedQueries.map((q) => q.id)).toContain("wikidata:seed:Q42");
    // …but no fetched graph payload is ever serialized (REQ-003).
    expect(JSON.stringify(doc)).not.toContain("materializations");
    expect(JSON.stringify(doc)).not.toContain("payload");
    expect(JSON.stringify(doc)).not.toContain("nodes");

    reset();
    await hydrateWorkspace(doc);

    const restored = useNamedQueryStore
      .getState()
      .queries.find((q) => q.id === "wikidata:seed:Q42");
    expect(restored?.producer).toMatchObject({
      kind: "remote",
      plan: {
        connectorId: "wikidata",
        sourceId: WD_UUID,
        operation: { kind: "lookup", entity: { id: "Q42" }, depth: 0 },
      },
    });

    // Q8: survival is not enough — the hydrated seed must be *selected for
    // re-fetch on mount* (SceneRoute keys off this selector). The old
    // `load-all:`-prefix gate would have skipped it, leaving the scene empty.
    const restorable = selectRestorableQueries(useNamedQueryStore.getState().queries);
    expect(restorable.map((q) => q.id)).toContain("wikidata:seed:Q42");
    expect(
      useNamedQueryStore
        .getState()
        .queries.filter((q) => q.id.startsWith("load-all:"))
    ).toHaveLength(0);
  });

  it("round-trips a semantic Wikidata remote path with its intent and beam width", async () => {
    const path: NamedQuery = {
      id: "wikidata:path:Q42-Q21:beam:abc123",
      handle: "wikidatapathq42toq21aboutsciencefiction",
      label: 'Semantic path: Douglas Adams to England ("science fiction")',
      origin: "user",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "20c17818-bb71-4cdc-8394-6d38549e9e1b",
          sourceName: "Wikidata",
          operation: {
            kind: "path",
            sources: [{ id: "Q42", label: "Douglas Adams" }],
            targets: [{ id: "Q21", label: "England" }],
            semantic: { intent: "science fiction", beamWidth: 4 },
          },
        },
      },
    };
    useNamedQueryStore.getState().setAll([path]);

    const doc = serializeWorkspace();

    reset();
    await hydrateWorkspace(doc);

    const restored = useNamedQueryStore.getState().queries.find((q) => q.id === path.id);
    // The whole plan — endpoints AND the semantic intent that makes this a beam
    // search rather than a strict BFS — survives serialize → hydrate, so the
    // recipient re-runs the same search the author did.
    expect(restored?.producer).toEqual(path.producer);
  });

  it("round-trips a multi-endpoint remote path as one plan, not a compound of pairs", async () => {
    const path: NamedQuery = {
      id: "wikidata:path:Q1_Q2__Q3_Q4:multi",
      handle: "wikidatapath_multi",
      label: "Path: 2 → 2 entities",
      origin: "user",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "20c17818-bb71-4cdc-8394-6d38549e9e1b",
          sourceName: "Wikidata",
          operation: {
            kind: "path",
            sources: [
              { id: "Q1", label: "Universe" },
              { id: "Q2", label: "Earth" },
            ],
            targets: [
              { id: "Q3", label: "Mars" },
              { id: "Q4", label: "Venus" },
            ],
          },
        },
      },
    };
    useNamedQueryStore.getState().setAll([path]);

    const doc = serializeWorkspace();

    reset();
    await hydrateWorkspace(doc);

    const restored = useNamedQueryStore.getState().queries.find((q) => q.id === path.id);
    // `sources`/`targets` are set-valued on the operation itself, so a 2×2 path
    // stays ONE runnable remote query across the round-trip.
    expect(restored?.producer).toEqual(path.producer);
    expect(selectRestorableQueries(useNamedQueryStore.getState().queries)).toHaveLength(1);
  });

  it("round-trips a compound Wikidata path query tree and restores the parent as the runnable unit", async () => {
    const sourceId = "20c17818-bb71-4cdc-8394-6d38549e9e1b";
    const childA: NamedQuery = {
      id: "wikidata:path:Q1__Q3",
      handle: "wikidatapathq1toq3",
      parentId: "wikidata:path:Q1_Q2__Q3_Q4",
      label: "Path: Universe to Mars",
      origin: "user",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId,
          sourceName: "Wikidata",
          operation: {
            kind: "path",
            sources: [{ id: "Q1", label: "Universe" }],
            targets: [{ id: "Q3", label: "Mars" }],
          },
        },
      },
    };
    const childB: NamedQuery = {
      ...childA,
      id: "wikidata:path:Q2__Q4",
      handle: "wikidatapathq2toq4",
      label: "Path: Earth to Venus",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId,
          sourceName: "Wikidata",
          operation: {
            kind: "path",
            sources: [{ id: "Q2", label: "Earth" }],
            targets: [{ id: "Q4", label: "Venus" }],
          },
        },
      },
    };
    const parent: NamedQuery = {
      id: "wikidata:path:Q1_Q2__Q3_Q4",
      handle: "wikidatapath_2x2",
      label: "Path: 2 → 2 entities",
      origin: "user",
      producer: {
        kind: "compound",
        op: "union",
        concurrency: 2,
        children: [childA, childB],
      },
    };
    useNamedQueryStore.getState().setAll([childA, childB, parent]);

    const doc = serializeWorkspace();

    reset();
    await hydrateWorkspace(doc);

    const restored = useNamedQueryStore.getState().queries;
    expect(restored.find((q) => q.id === parent.id)?.producer).toMatchObject({
      kind: "compound",
      op: "union",
      concurrency: 2,
    });
    expect(restored.find((q) => q.id === childA.id)?.parentId).toBe(parent.id);
    expect(selectRestorableQueries(restored).map((q) => q.id)).toEqual([parent.id]);
  });

  it("loads a path saved with its stops as id lists as byId stops (#233)", async () => {
    await hydrateWorkspace({
      version: 1,
      sources: [],
      namedQueries: [
        {
          id: "path:old",
          handle: "path_old",
          label: "Path: Frame → Wheel",
          origin: "user",
          action: "highlight",
          producer: {
            kind: "pipeline",
            source: { kind: "path", stops: [["frame"], ["wheel", "fork"]], avoid: ["contains"] },
            effectors: [],
          },
        },
      ],
    });
    const restored = useNamedQueryStore.getState().queries.find((query) => query.id === "path:old");
    expect(restored?.producer).toEqual({
      kind: "pipeline",
      source: {
        kind: "path",
        stops: [byId(["frame"]), byId(["wheel", "fork"])],
        avoid: ["contains"],
      },
      effectors: [],
    });
  });

  it("round-trips user query appearance action fields without a separate bindings array", async () => {
    useNamedQueryStore.getState().setAll([userQuery]);

    const doc = serializeWorkspace();
    expect(doc).not.toHaveProperty("bindings");

    reset();
    await hydrateWorkspace(doc);

    const restored = useNamedQueryStore.getState().queries.find((q) => q.id === "q-user");
    expect(restored?.action).toBe("highlight");
    expect(restored?.enabled).toBe(true);
    expect(restored?.params).toEqual({ color: "#ff0000", mode: "dim", hops: 2 });
  });

  it("is a stable fixed point: serialize -> hydrate -> serialize is identical", async () => {
    useSceneDataSourceStore.getState().attachSource("proj-1", "Project One", "imported");
    useNamedQueryStore.getState().setAll([userQuery]);

    const first = serializeWorkspace();
    await hydrateWorkspace(first);
    const second = serializeWorkspace();

    expect(second).toEqual(first);
  });

  it("opens a V1 doc whose Group by line draws as the live Group by, and saves it back as one (spec 7.6)", async () => {
    const doc: WorkspaceDocV1 = {
      version: 1,
      sources: [],
      namedQueries: [
        userQuery,
        {
          id: "grouping:old",
          handle: "groupfolder",
          origin: "user",
          producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true },
        },
      ],
    };

    await hydrateWorkspace(doc);

    const lines = useNamedQueryStore.getState().queries.filter((q) => q.producer.kind === "grouping");
    expect(lines.map((q) => q.id)).toEqual(["grouping:live"]);
    expect(lines[0]).toMatchObject({ origin: "system", producer: { arrange: true, outline: true } });

    const saved = serializeWorkspace();
    expect(saved.namedQueries.filter((q) => q.producer.kind === "grouping").map((q) => q.id)).toEqual(["grouping:live"]);
    await hydrateWorkspace(saved);
    expect(serializeWorkspace()).toEqual(saved);
  });

  it("keeps the old line a saved Block names as a copy that draws nothing, beside the live one", async () => {
    const doc: WorkspaceDocV1 = {
      version: 1,
      sources: [],
      namedQueries: [
        {
          id: "grouping:old",
          handle: "groupfolder",
          origin: "user",
          producer: { kind: "grouping", keys: [{ kind: "folder" }], arrange: true, outline: true },
        },
      ],
      sequences: [{ id: "s", title: "Tour", blocks: [{ id: "b", enables: ["groupfolder"] }] }],
    };

    await hydrateWorkspace(doc);

    const lines = useNamedQueryStore.getState().queries.filter((q) => q.producer.kind === "grouping");
    expect(lines.map((q) => q.id).sort()).toEqual(["grouping:live", "grouping:old"]);
    expect(lines.find((q) => q.id === "grouping:old")?.producer).toMatchObject({ arrange: false, outline: false });
  });

  it("saves the group cohesion knob, and an older doc without it opens at the default (#116)", async () => {
    useSimulationConfigStore.getState().setGroupCohesion01(0.85);
    const saved = serializeWorkspace();
    expect(saved.groupCohesion01).toBe(0.85);

    useSimulationConfigStore.getState().setGroupCohesion01(0.1);
    await hydrateWorkspace(saved);
    expect(useSimulationConfigStore.getState().groupCohesion01).toBe(0.85);

    const { groupCohesion01: _dropped, ...older } = saved;
    await hydrateWorkspace(older);
    expect(useSimulationConfigStore.getState().groupCohesion01).toBe(DEFAULT_GROUP_COHESION);
  });

  it("saves Height by, and an older or malformed doc opens with it off (semantra/obsidian-demo/145)", async () => {
    useSimulationConfigStore.getState().setHeightBy({ by: "field", field: "created" });
    const saved = serializeWorkspace();
    expect(saved.heightBy).toEqual({ by: "field", field: "created" });

    useSimulationConfigStore.getState().setHeightBy({ by: "role" });
    await hydrateWorkspace(parseWorkspaceDocV1(JSON.parse(JSON.stringify(saved))));
    expect(useSimulationConfigStore.getState().heightBy).toEqual({ by: "field", field: "created" });

    const { heightBy: _dropped, ...older } = saved;
    await hydrateWorkspace(older);
    expect(useSimulationConfigStore.getState().heightBy).toBeNull();
    expect(serializeWorkspace()).not.toHaveProperty("heightBy");

    useSimulationConfigStore.getState().setHeightBy({ by: "role" });
    await hydrateWorkspace({ ...older, heightBy: { by: "colour" } as never });
    expect(useSimulationConfigStore.getState().heightBy).toBeNull();
  });

  it("resets transient scene state on hydrate, but keeps the doc's sources and queries", async () => {
    // Populate every transient, scene-scoped store as the *prior* workspace would.
    useSelectionStore.getState().applyNodes(new Set(["old-a", "old-b"]));
    useSelectionStore.getState().applyEdges(new Set(["old-a->old-b"]));
    useSelectionStore.getState().setInspectedNodeId("old-a");
    useSelectionStore.getState().setDragNodes(new Set(["old-b"]));
    useLabelStore
      .getState()
      .applyDiff(new Map([["old-a", { text: "Old A" }]]), new Set());
    useLabelStore.getState().setDerivationLabelNodeIds(new Set(["old-a"]));
    useInteractivePathStore.getState().activate("old-a");
    useProjectionFocusStore
      .getState()
      .setFocusSource("prior-selection", new Set(["old-a"]), "dim");
    useOntologyPreviewStore
      .getState()
      .setPreview(new Set(["old-a"]), new Set(["old-a->old-b"]));

    const doc: WorkspaceDocV1 = {
      version: 1,
      sources: [
        {
          sourceId: "proj-new",
          connectorId: "imported",
          displayName: "Project New",
          ref: { sourceId: "proj-new" },
        },
      ],
      namedQueries: [userQuery],
    };

    await hydrateWorkspace(doc);

    // Every transient store is back to its initial (empty) state.
    const selection = useSelectionStore.getState();
    expect(selection.nodes.size).toBe(0);
    expect(selection.edges.size).toBe(0);
    expect(selection.inspectedNodeId).toBeNull();
    expect(selection.dragNodes.size).toBe(0);

    const labels = useLabelStore.getState();
    expect(labels.labels.size).toBe(0);
    expect(labels.derivationLabelNodeIds.size).toBe(0);

    const interactivePath = useInteractivePathStore.getState();
    expect(interactivePath.isActive).toBe(false);
    expect(interactivePath.startNodeId).toBeNull();

    const projection = useProjectionFocusStore.getState();
    expect(projection.focusSet.size).toBe(0);
    expect(projection.mode).toBe("off");

    const ontologyPreview = useOntologyPreviewStore.getState();
    expect(ontologyPreview.previewedNodeIds.size).toBe(0);
    expect(ontologyPreview.previewedEdgeKeys.size).toBe(0);
    expect(ontologyPreview.highlightedEdgeKeys.size).toBe(0);

    // …while the imported doc's sources and queries survive the reset.
    expect(
      useSceneDataSourceStore.getState().attachedSources.get("proj-new"),
    ).toMatchObject({ sourceId: "proj-new", sourceName: "Project New" });
    expect(useNamedQueryStore.getState().queries.map((q) => q.id)).toEqual([
      "q-user",
    ]);
  });

  it("throws on an unsupported document version", async () => {
    await expect(
      hydrateWorkspace({ version: 2 } as unknown as WorkspaceDocV1),
    ).rejects.toThrow();
  });

  it("validates before clearing: a v1-stamped doc with shape drift is rejected with the prior workspace fully intact", async () => {
    // Seed a known workspace as the returning visitor's live state.
    useSceneDataSourceStore.getState().attachSource("proj-keep", "Keep Me", "imported");
    useNamedQueryStore.getState().setAll([userQuery]);

    // A v1-stamped doc missing `namedQueries` — passes the old `version === 1`
    // gate but is structurally malformed. Today this throws MID-hydrate, after
    // the destructive clears at :147-149. The migrate-before-clear contract
    // must reject it up front and leave the live stores untouched.
    const drifted = { version: 1, sources: [] } as unknown as WorkspaceDocV1;

    await expect(hydrateWorkspace(drifted)).rejects.toThrow();

    // Nothing was cleared: the prior source and query survive intact.
    expect(
      useSceneDataSourceStore.getState().attachedSources.get("proj-keep"),
    ).toMatchObject({ sourceId: "proj-keep", sourceName: "Keep Me" });
    expect(useNamedQueryStore.getState().queries.map((q) => q.id)).toEqual([
      "q-user",
    ]);
  });

  it("camera pose is dropped from persistence (ruling R5 / CU24): fresh saves omit it, legacy docs with it still hydrate cleanly", async () => {
    // Fresh save never writes a `camera` key.
    useSceneDataSourceStore.getState().attachSource("proj-1", "Project One", "imported");
    const freshDoc = serializeWorkspace();
    expect(freshDoc).not.toHaveProperty("camera");
    expect(JSON.stringify(freshDoc)).not.toContain("camera");

    // A legacy doc that still has a `camera` section (written before CU24)
    // hydrates without error — the field is tolerated but ignored.
    const legacyDoc = {
      version: 1,
      sources: [],
      namedQueries: [],
      camera: {
        position: { x: 1, y: 2, z: 3 },
        target: { x: 0, y: 0, z: 0 },
      },
    } as WorkspaceDocV1;

    reset();
    await expect(hydrateWorkspace(legacyDoc)).resolves.not.toThrow();

    // Hydrating a legacy doc must not resurrect a `camera` key on the next save.
    const resavedDoc = serializeWorkspace();
    expect(resavedDoc).not.toHaveProperty("camera");
  });

  it("round-trips a narrated block", () => {
    const doc = {
      version: 1 as const,
      sources: [],
      namedQueries: [],
      sequences: [
        {
          id: "s1",
          title: "Tour",
          blocks: [
            {
              id: "b1",
              enables: ["h1"],
              narration: { title: "Step one", body: "Body copy." },
              anchor: "canvas" as const,
              gate: "material-added" as const,
            },
          ],
        },
      ],
    };
    expect(() => parseWorkspaceDocV1(doc)).not.toThrow();
    expect(parseWorkspaceDocV1(doc).sequences?.[0].blocks[0].narration?.title).toBe("Step one");
  });

  it("rejects a malformed narration object", () => {
    const doc = {
      version: 1 as const,
      sources: [],
      namedQueries: [],
      sequences: [
        { id: "s1", title: "T", blocks: [{ id: "b1", enables: [], narration: { title: 5 } }] },
      ],
    };
    expect(() => parseWorkspaceDocV1(doc)).toThrow("Workspace document is malformed.");
  });

  it("accepts an unknown anchor so newer documents open in older builds", () => {
    const doc = {
      version: 1 as const,
      sources: [],
      namedQueries: [],
      sequences: [
        {
          id: "s1",
          title: "T",
          blocks: [{ id: "b1", enables: [], anchor: "some-future-anchor" }],
        },
      ],
    };
    expect(() => parseWorkspaceDocV1(doc)).not.toThrow();
  });

  it("accepts an unknown gate so newer documents open in older builds", () => {
    const doc = {
      version: 1 as const,
      sources: [],
      namedQueries: [],
      sequences: [
        {
          id: "s1",
          title: "T",
          blocks: [{ id: "b1", enables: [], gate: "some-future-gate" }],
        },
      ],
    };
    expect(() => parseWorkspaceDocV1(doc)).not.toThrow();
  });
});
