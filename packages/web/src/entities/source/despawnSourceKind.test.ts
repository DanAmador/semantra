import { beforeEach, describe, expect, it } from "vitest";

import "@/entities/query/lib/connectors";
import { useSceneDataSourceStore } from "./sceneDataSourceStore";
import { useSourceBindingStore } from "./sourceBindingStore";
import { useSourceRuntimeStore } from "./sourceRuntimeStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useOntologySchemaStore } from "@/entities/ontology/store/ontologySchemaStore";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";


// `despawnSourceKind`'s empty-tag GC calls `brain.getCounts()` ONCE instead of scanning
// per tag. Exercised end-to-end via `clearSource`, the only public entry point that
// reaches `despawnSourceKind`.
describe("despawnSourceKind empty-tag GC (via clearSource)", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map() });
    useSourceBindingStore.getState().clearAll();
    useSourceRuntimeStore.getState().clearAll();
    useOntologySchemaStore.getState().setNodeTags([]);
  });

  it("removes a nodeTag only once its kind's getCounts() entry hits zero", () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src", "Source", "imported");

    // Seed the brain with two kinds directly (mutate is synchronous, unlike
    // the store's async ingest) and register both as active nodeTags.
    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("p1", { id: "p1", label: "P1", type: "Person", active: true });
    brain.mutate.addNode("c1", { id: "c1", label: "C1", type: "Company", active: true });
    useOntologySchemaStore.getState().setNodeTags(["Person", "Company"]);

    // Mark "Person" as a spawned kind of `src` so `despawnSourceKind` runs for
    // it, then drop the underlying node so getCounts() reports zero for it.
    useSourceRuntimeStore.setState((state) => {
      const next = new Map(state.sourceRuntimes);
      const runtime = next.get("src");
      if (!runtime) throw new Error("runtime missing");
      next.set("src", { ...runtime, spawnedKinds: new Set(["Person"]) });
      return { sourceRuntimes: next };
    });
    brain.mutate.dropNode("p1");

    expect(useGraphStore.getState().brain.getCounts().nodeCountsByKind["Person"]).toBeUndefined();

    scene.clearSource("src");

    const remaining = Array.from(useOntologySchemaStore.getState().nodeTags).sort();
    expect(remaining).toEqual(["Company"]);
  });

  it("keeps a nodeTag whose kind still has nodes elsewhere in the graph", () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src", "Source", "imported");

    const brain = useGraphStore.getState().brain;
    brain.mutate.addNode("p1", { id: "p1", label: "P1", type: "Person", active: true });
    brain.mutate.addNode("p2", { id: "p2", label: "P2", type: "Person", active: true });
    useOntologySchemaStore.getState().setNodeTags(["Person"]);

    useSourceRuntimeStore.setState((state) => {
      const next = new Map(state.sourceRuntimes);
      const runtime = next.get("src");
      if (!runtime) throw new Error("runtime missing");
      next.set("src", { ...runtime, spawnedKinds: new Set(["Person"]) });
      return { sourceRuntimes: next };
    });
    // Only p1 belongs to `src`'s tracked nodes conceptually; drop it but leave
    // p2 (simulating another source/subgraph still holding a "Person" node).
    brain.mutate.dropNode("p1");

    expect(useGraphStore.getState().brain.getCounts().nodeCountsByKind["Person"]).toBe(1);

    scene.clearSource("src");

    expect(Array.from(useOntologySchemaStore.getState().nodeTags)).toEqual(["Person"]);
  });
});
