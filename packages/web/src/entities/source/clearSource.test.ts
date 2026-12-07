import { beforeEach, describe, expect, it } from "vitest";

import "@/entities/query/lib/connectors";
import { useSceneDataSourceStore } from "./sceneDataSourceStore";
import { useSourceBindingStore } from "./sourceBindingStore";
import { useSourceRuntimeStore } from "./sourceRuntimeStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import {
  LOOKUP_LIMIT_DEFAULT,
  type RemoteQueryPlan,
} from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/** The whole-source import a `load` operation performs. */
const loadPlan = (sourceId: string): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "wikidata",
  sourceId,
  sourceName: sourceId,
  operation: { kind: "load" },
});


const payload = (
  nodes: Array<{ id: string; label: string; type: string }>,
  links: Array<{ id: string; source: string; target: string; type: string }> = [],
) => ({ nodes, links });

describe("sceneDataSourceStore.clearSource", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map(), edgeSourceIndex: new Map() });
    useSourceBindingStore.getState().clearAll();
    useSourceRuntimeStore.getState().clearAll();
  });

  it("clears only the target source's nodes, leaving other sources intact", async () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("source-a", "Source A", "wikidata");
    scene.attachSource("source-b", "Source B", "wikidata");

    // Wikidata materializes seed/expand as compound subgraphs — the path
    // `despawnAll` does NOT cover, which is the bug clearSource exists to fix.
    await scene.spawnSubgraph(
      "source-a",
      "seed",
      payload(
        [
          { id: "a1", label: "A1", type: "Entity" },
          { id: "a2", label: "A2", type: "Entity" },
        ],
        [{ id: "a-link", source: "a1", target: "a2", type: "rel" }],
      ),
    );
    await scene.spawnSubgraph("source-b", "seed", payload([{ id: "b1", label: "B1", type: "Entity" }]));

    useSceneDataSourceStore.getState().clearSource("source-a");

    // `sourceIndex` is the synchronous record `removeSource` reads/deletes (the
    // brain's render graph is populated by an async ingest pipeline, so it can't
    // be asserted synchronously). Clearing A must drop A's compound entry and
    // leave B's entry — and its nodes — untouched.
    const sourceIndex = useGraphStore.getState().sourceIndex;
    expect(sourceIndex.has("source-a:seed")).toBe(false);
    expect(sourceIndex.has("source-b:seed")).toBe(true);
    expect(Array.from(sourceIndex.get("source-b:seed") ?? [])).toEqual(["b1"]);

    // Source A stays attached (re-seedable); its spawned subgraphs are gone.
    const attached = useSceneDataSourceStore.getState().attachedSources;
    expect(attached.has("source-a")).toBe(true);
    expect(
      useSourceRuntimeStore.getState().sourceRuntimes.get("source-a")?.spawnedSubgraphs.size ?? 0,
    ).toBe(0);
  });

  it("drops only the cleared source's materialized NamedQueries", async () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("source-a", "Source A", "wikidata");
    scene.attachSource("source-b", "Source B", "wikidata");
    await scene.spawnSubgraph("source-a", "seed", payload([{ id: "a1", label: "A1", type: "Entity" }]));
    await scene.spawnSubgraph("source-b", "seed", payload([{ id: "b1", label: "B1", type: "Entity" }]));

    const nq = useNamedQueryStore.getState();
    nq.upsert({
      id: "load-all:source-a",
      handle: "loadall_a",
      producer: { kind: "remote", plan: loadPlan("source-a") },
    });
    nq.upsert({
      id: "expand-a",
      handle: "expand_a",
      producer: {
        kind: "remote",
        plan: {
          kind: "remote",
          connectorId: "wikidata",
          sourceId: "source-a",
          sourceName: "Source A",
          operation: {
            kind: "lookup",
            entity: { id: "a1", label: "A1" },
            depth: 1,
            direction: "both",
            limit: LOOKUP_LIMIT_DEFAULT,
          },
        },
      },
    });
    nq.upsert({
      id: "load-all:source-b",
      handle: "loadall_b",
      producer: { kind: "remote", plan: loadPlan("source-b") },
    });

    useSceneDataSourceStore.getState().clearSource("source-a");

    expect(
      useNamedQueryStore
        .getState()
        .queries.map((q) => q.id)
        .sort(),
    ).toEqual(["load-all:source-b"]);
  });
});
