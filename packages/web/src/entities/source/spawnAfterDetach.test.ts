import { beforeEach, describe, expect, it } from "vitest";

import "@/entities/query/lib/connectors";
import { useSceneDataSourceStore } from "./sceneDataSourceStore";
import { useSourceBindingStore } from "./sourceBindingStore";
import { useSourceRuntimeStore } from "./sourceRuntimeStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

const payload = { nodes: [{ id: "a1", label: "A1", type: "Entity" }], links: [] };

describe("a run that lands after its source was detached (093)", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map(), edgeSourceIndex: new Map() });
    useSourceBindingStore.getState().clearAll();
    useSourceRuntimeStore.getState().clearAll();
  });

  it("ingests nothing and leaves no runtime record", async () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("source-a", "Source A", "wikidata");

    // The run is in flight (its payload is being ingested) when the person removes the source.
    const landing = scene.spawnSubgraph("source-a", "seed", payload);
    scene.detachSource("source-a");
    await landing;

    expect(useGraphStore.getState().sourceIndex.has("source-a:seed")).toBe(false);
    expect(useGraphStore.getState().brain.graph.order).toBe(0);
    expect(useSourceRuntimeStore.getState().sourceRuntimes.has("source-a")).toBe(false);
    expect(useSceneDataSourceStore.getState().attachedSources.has("source-a")).toBe(false);
  });

  it("still spawns for a source only its Query names, as undo brings one back", async () => {
    useNamedQueryStore.getState().upsert({
      id: "load-all:source-a",
      handle: "loadall_a",
      producer: {
        kind: "remote",
        plan: { kind: "remote", connectorId: "wikidata", sourceId: "source-a", sourceName: "Source A", operation: { kind: "load" } },
      },
    });

    await useSceneDataSourceStore.getState().spawnSubgraph("source-a", "seed", payload);

    expect(useGraphStore.getState().sourceIndex.has("source-a:seed")).toBe(true);
    expect(useSourceRuntimeStore.getState().sourceRuntimes.get("source-a")?.spawnedSubgraphs.has("seed")).toBe(true);
  });
});
