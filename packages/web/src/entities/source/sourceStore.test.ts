import { beforeEach, describe, expect, it } from "vitest";

import "@/entities/query/lib/connectors";
import { deriveAttachedSources, useSceneDataSourceStore } from "./sceneDataSourceStore";
import type { SourceBinding } from "./sourceBindingStore";
import { useSourceBindingStore } from "./sourceBindingStore";
import type { SourceRuntimeState } from "./sourceRuntimeStore";
import { useSourceRuntimeStore } from "./sourceRuntimeStore";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { triplesFromPayload } from "@/entities/query/lib/tripleView";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";


const node = (id: string, type = "Entity", properties: Record<string, unknown> = {}) => ({
  id,
  label: id.toUpperCase(),
  type,
  properties,
});
const link = (id: string, source: string, target: string, type = "rel") => ({
  id,
  source,
  target,
  type,
});

describe("triplesFromPayload", () => {
  it("derives property triples from node properties and relation triples from links", () => {
    const triples = triplesFromPayload({
      nodes: [node("n1", "Person", { occupation: "Physicist" }), node("n2", "Award")],
      links: [link("e1", "n1", "n2", "received")],
    });

    const property = triples.find((t) => t.kind === "property");
    expect(property).toMatchObject({ subject: { id: "n1" }, value: "Physicist" });

    const relation = triples.find((t) => t.kind === "relation");
    expect(relation).toMatchObject({
      id: "e1",
      subject: { id: "n1" },
      // Relation predicates now go through the same humanizer as property
      // predicates (Task 1, requirement 1.2), so a raw edge type like
      // "received" renders as "Received", not the raw lowercase string.
      predicate: "Received",
      object: { id: "n2" },
    });
  });
});

describe("loadNodesIntoScene", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map(), edgeSourceIndex: new Map() });
    useSourceBindingStore.getState().clearAll();
    useSourceRuntimeStore.getState().clearAll();
  });

  it("spawns only the requested nodes (+ internal links) from the given store payload", async () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src", "Source", "imported");
    const store = { nodes: [node("a"), node("b"), node("c")], links: [link("ab", "a", "b")] };

    await scene.loadNodesIntoScene("src", store, ["a", "b"]);

    // sourceIndex (synchronous) records exactly the loaded subgraph's nodes.
    const idx = useGraphStore.getState().sourceIndex;
    const loaded = Array.from(idx.values()).flatMap((s) => Array.from(s)).sort();
    expect(loaded).toEqual(["a", "b"]); // c not loaded
  });
});

const binding = (
  sourceId: string,
  sourceName = sourceId,
  connectorId: SourceBinding["connectorId"] = "imported"
): SourceBinding => ({ sourceId, sourceName, connectorId });

const runtime = (
  sourceId: string,
  overrides: Partial<SourceRuntimeState> = {}
): SourceRuntimeState => ({
  sourceId,
  status: "loading",
  graphData: undefined,
  spawnedKinds: new Set(),
  spawnedSubgraphs: new Set(),
  ...overrides,
});

const remoteQuery = (
  id: string,
  sourceId: string,
  overrides: Partial<NamedQuery> = {}
): NamedQuery => ({
  id,
  handle: id,
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "imported",
      sourceId,
      sourceName: sourceId,
      operation: { kind: "load" },
    },
  },
  ...overrides,
});

describe("deriveAttachedSources (pure projector)", () => {
  it("surfaces an explicitly bound source, defaulting status/spawnedKinds when no runtime exists yet", () => {
    const result = deriveAttachedSources(
      new Map([["s1", binding("s1", "Source One", "imported")]]),
      new Map(),
      []
    );
    expect(Array.from(result.keys())).toEqual(["s1"]);
    expect(result.get("s1")).toMatchObject({
      sourceId: "s1",
      sourceName: "Source One",
      connectorId: "imported",
      status: "loading",
      graphData: undefined,
    });
    expect(result.get("s1")!.spawnedKinds.size).toBe(0);
  });

  it("layers runtime status/graphData/spawnedKinds onto a bound source", () => {
    const graphData = { nodes: [], links: [] };
    const result = deriveAttachedSources(
      new Map([["s1", binding("s1")]]),
      new Map([["s1", runtime("s1", { status: "loaded", graphData, spawnedKinds: new Set(["Person"]) })]]),
      []
    );
    const source = result.get("s1")!;
    expect(source.status).toBe("loaded");
    expect(source.graphData).toBe(graphData);
    expect(Array.from(source.spawnedKinds)).toEqual(["Person"]);
  });

  it("surfaces a remote-producer query's source even with no binding (implicit activation)", () => {
    const result = deriveAttachedSources(
      new Map(),
      new Map(),
      [remoteQuery("q1", "wikidata-src", { producer: { kind: "remote", plan: { kind: "remote", connectorId: "wikidata", sourceId: "wikidata-src", sourceName: "Wikidata", operation: { kind: "load" } } } })]
    );
    expect(Array.from(result.keys())).toEqual(["wikidata-src"]);
    expect(result.get("wikidata-src")).toMatchObject({
      sourceId: "wikidata-src",
      sourceName: "Wikidata",
      connectorId: "wikidata",
      status: "loading",
    });
  });

  it("does not surface a query's source whose connector this build does not register (#171 Q3)", () => {
    const result = deriveAttachedSources(
      new Map(),
      new Map(),
      [remoteQuery("q1", "retired-src", { producer: { kind: "remote", plan: { kind: "remote", connectorId: "retired" as never, sourceId: "retired-src", sourceName: "Retired", operation: { kind: "load" } } } })]
    );
    expect(result.size).toBe(0);
  });

  it("binding takes precedence over a query referencing the same source (binding pass runs first)", () => {
    const result = deriveAttachedSources(
      new Map([["s1", binding("s1", "Bound Name", "imported")]]),
      new Map(),
      [remoteQuery("q1", "s1", { producer: { kind: "remote", plan: { kind: "remote", connectorId: "wikidata", sourceId: "s1", sourceName: "Query Name", operation: { kind: "load" } } } })]
    );
    expect(result.size).toBe(1);
    expect(result.get("s1")).toMatchObject({ sourceName: "Bound Name", connectorId: "imported" });
  });

  it("preserves iteration order: bindings first (insertion order), then query-only sources", () => {
    const result = deriveAttachedSources(
      new Map([
        ["b2", binding("b2")],
        ["b1", binding("b1")],
      ]),
      new Map(),
      [remoteQuery("q1", "q-only")]
    );
    expect(Array.from(result.keys())).toEqual(["b2", "b1", "q-only"]);
  });
});

describe("attachedSources identity retention", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useSourceBindingStore.getState().clearAll();
    useSourceRuntimeStore.getState().clearAll();
  });

  it("REGRESSION: an unrelated named-query label edit leaves attachedSources identity unchanged", () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src", "Source", "imported");
    useNamedQueryStore.getState().upsert(remoteQuery("q1", "src", { label: "Original" }));

    const before = useSceneDataSourceStore.getState().attachedSources;
    useNamedQueryStore.getState().setLabel("q1", "Renamed");
    const after = useSceneDataSourceStore.getState().attachedSources;

    expect(Object.is(before, after)).toBe(true);
  });

  it("REGRESSION: toggling a named query's enabled flag leaves attachedSources identity unchanged", () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src", "Source", "imported");
    useNamedQueryStore.getState().upsert(remoteQuery("q1", "src", { enabled: true }));

    const before = useSceneDataSourceStore.getState().attachedSources;
    useNamedQueryStore.getState().setEnabled("q1", false);
    const after = useSceneDataSourceStore.getState().attachedSources;

    expect(Object.is(before, after)).toBe(true);
  });

  it("REGRESSION: a named query's run-status update leaves attachedSources identity unchanged", () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src", "Source", "imported");
    useNamedQueryStore.getState().upsert(remoteQuery("q1", "src"));

    const before = useSceneDataSourceStore.getState().attachedSources;
    useNamedQueryStore.getState().setStatus("q1", { state: "running" });
    const afterRunning = useSceneDataSourceStore.getState().attachedSources;
    useNamedQueryStore.getState().setStatus("q1", { state: "done", count: 3 });
    const afterDone = useSceneDataSourceStore.getState().attachedSources;

    expect(Object.is(before, afterRunning)).toBe(true);
    expect(Object.is(before, afterDone)).toBe(true);
  });

  it("POSITIVE: attaching a new source publishes a new identity", () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src1", "Source One", "imported");
    const before = useSceneDataSourceStore.getState().attachedSources;

    scene.attachSource("src2", "Source Two", "imported");
    const after = useSceneDataSourceStore.getState().attachedSources;

    expect(Object.is(before, after)).toBe(false);
    expect(after.size).toBe(before.size + 1);
  });

  it("POSITIVE: a source status change publishes a new identity", () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src", "Source", "imported");
    const before = useSceneDataSourceStore.getState().attachedSources;

    scene.setSourceStatus("src", "error");
    const after = useSceneDataSourceStore.getState().attachedSources;

    expect(Object.is(before, after)).toBe(false);
    expect(after.get("src")?.status).toBe("error");
  });

  it("POSITIVE: a graphData swap (setSourceData) publishes a new identity", () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src", "Source", "imported");
    const before = useSceneDataSourceStore.getState().attachedSources;

    scene.setSourceData("src", { nodes: [node("a")], links: [] });
    const after = useSceneDataSourceStore.getState().attachedSources;

    expect(Object.is(before, after)).toBe(false);
    expect(after.get("src")?.graphData).toEqual({ nodes: [node("a")], links: [] });
  });

  it("POSITIVE: a spawnedKinds change (via clearSource despawn) publishes a new identity", () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src", "Source", "imported");
    useGraphStore.setState({ brain: createGraphologyBrain(), sourceIndex: new Map(), edgeSourceIndex: new Map() });
    useSourceRuntimeStore.setState((state) => {
      const next = new Map(state.sourceRuntimes);
      const rt = next.get("src")!;
      next.set("src", { ...rt, spawnedKinds: new Set(["Person"]) });
      return { sourceRuntimes: next };
    });

    const before = useSceneDataSourceStore.getState().attachedSources;
    expect(before.get("src")?.spawnedKinds.has("Person")).toBe(true);

    scene.clearSource("src");
    const after = useSceneDataSourceStore.getState().attachedSources;

    expect(Object.is(before, after)).toBe(false);
    expect(after.get("src")?.spawnedKinds.has("Person")).toBe(false);
  });

  it("POSITIVE: detaching a source publishes a new identity (membership change)", () => {
    const scene = useSceneDataSourceStore.getState();
    scene.attachSource("src", "Source", "imported");
    const before = useSceneDataSourceStore.getState().attachedSources;

    scene.detachSource("src");
    const after = useSceneDataSourceStore.getState().attachedSources;

    expect(Object.is(before, after)).toBe(false);
    expect(after.has("src")).toBe(false);
  });
});
