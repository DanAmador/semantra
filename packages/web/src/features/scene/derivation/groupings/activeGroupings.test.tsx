// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getActiveGroupings, groupingVocabularyFor } from "./activeGroupings";
import { groupingAlgorithmTasks } from "./groupingAlgorithmTasks";
import { useActiveGroupings } from "./useActiveGroupings";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { seedDrawnGrouping } from "@/entities/query/__fixtures__/drawnGrouping";
import { setLiveGrouping, setGroupingFlag } from "@/entities/query/command/groupingCommands";
import { byKind } from "@/entities/query/model/derivedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

// Two folders, two communities, one kind each: enough to see nesting, naming and scope.
const PAYLOAD = {
  nodes: [
    { id: "main", label: "main.ts", type: "code", properties: { community: 1, source_file: "src/main.ts" } },
    { id: "a", label: "a.ts", type: "code", properties: { community: 1, source_file: "src/a.ts" } },
    { id: "b", label: "b.ts", type: "code", properties: { community: 1, source_file: "src/b.ts" } },
    { id: "readme", label: "README.md", type: "document", properties: { community: 2, source_file: "docs/README.md" } },
    { id: "guide", label: "guide.md", type: "document", properties: { community: 2, source_file: "docs/guide.md" } },
    { id: "faq", label: "faq.md", type: "document", properties: { community: 2, source_file: "docs/faq.md" } },
  ],
  links: [
    { id: "main-a", source: "main", target: "a", type: "calls" },
    { id: "main-b", source: "main", target: "b", type: "calls" },
    { id: "readme-guide", source: "readme", target: "guide", type: "references" },
    { id: "readme-faq", source: "readme", target: "faq", type: "references" },
  ],
};

const brain = () => useGraphStore.getState().brain;

beforeEach(async () => {
  vi.useRealTimers();
  useNamedQueryStore.getState().clear();
  // A fresh brain each test: algorithm results are kept per brain, and would carry over.
  useGraphStore.setState({ brain: createGraphologyBrain() });
  useGraphStore.getState().resetScene();
  await useGraphStore.getState().ingest(PAYLOAD, { sourceId: "sample" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("getActiveGroupings: the non-React getter", () => {
  it("is empty with no Grouping line", () => {
    expect(getActiveGroupings()).toEqual({});
  });

  it("resolves the line holding each switch to its Groups and membership", () => {
    const line = setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    const active = getActiveGroupings();
    expect(active.arrange).toBe(active.outline);
    expect(active.outline).toMatchObject({ queryId: line.id, handle: line.handle, character: "category" });
    // Two Groups of three, so they list by name.
    expect(active.outline!.groups.map((group) => group.label)).toEqual([
      "Around README.md",
      "Around main.ts",
    ]);
    const mainGroup = active.outline!.groups.find((group) => group.label === "Around main.ts")!;
    expect(active.outline!.membership.get("a")).toEqual([mainGroup.id]);
  });

  it("gives Arrange and Outline to two different lines", () => {
    const folderLine = seedDrawnGrouping({ keys: [{ kind: "folder" }] }, { enabled: false });
    const communityLine = setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    setGroupingFlag(folderLine.id, "arrange", true);
    const active = getActiveGroupings();
    expect(active.arrange?.queryId).toBe(folderLine.id);
    expect(active.arrange?.groups.map((group) => group.label)).toEqual(["docs", "src"]);
    expect(active.outline?.queryId).toBe(communityLine.id);
  });

  it("applies the scope", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }], scope: byKind("document") });
    const active = getActiveGroupings();
    expect(active.outline?.groups.map((group) => group.label)).toEqual(["docs"]);
    expect(active.outline?.membership.has("main")).toBe(false);
  });

  it("returns the same result while neither the topology nor the Grouping changes", () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const first = getActiveGroupings();
    // An unrelated query and a paint-only attribute change don't touch it.
    useNamedQueryStore.getState().upsert({
      id: "p",
      handle: "p",
      producer: { kind: "pipeline", source: byKind("code"), effectors: [] },
    });
    useGraphStore.getState().updateNodeAttributes("a", { isDimmed: true });
    expect(getActiveGroupings()).toBe(first);
  });

  it("recomputes after a topology change", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const first = getActiveGroupings();
    await useGraphStore.getState().ingest(
      {
        nodes: [{ id: "c", label: "c.ts", type: "code", properties: { source_file: "lib/c.ts" } }],
        links: [],
      },
      { sourceId: "sample" }
    );
    const next = getActiveGroupings();
    expect(next).not.toBe(first);
    expect(next.outline?.membership.has("c")).toBe(true);
  });

  it("runs Louvain once per graph, however many Groupings read it (#126)", () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    const spy = vi.spyOn(groupingAlgorithmTasks, "runGroupingAlgorithm");
    getActiveGroupings();
    setLiveGrouping({ keys: [{ kind: "folder" }, { kind: "algorithm", algorithm: "louvain" }] });
    getActiveGroupings();
    getActiveGroupings();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toMatchObject({ algorithm: "louvain", order: 6 });
  });

  it("groups by components and k-core too, stamped with the result they read", () => {
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "components" }] });
    const byComponents = getActiveGroupings().outline!;
    expect(byComponents.groups.map((group) => group.label)).toEqual(["Around README.md", "Around main.ts"]);
    expect(byComponents.algorithmStamp).toMatch(/^components#/);
    expect(byComponents.pending).toBeUndefined();

    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "k-core" }] });
    const byCore = getActiveGroupings().outline!;
    // Two stars: every linked node is in core 1.
    expect(byCore.groups.map((group) => [group.label, group.memberCount])).toEqual([["core 1", 6]]);
  });

  it("runs a scoped Grouping's algorithm on the scope's part of the graph only", () => {
    const spy = vi.spyOn(groupingAlgorithmTasks, "runGroupingAlgorithm");
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "components" }], scope: byKind("document") });
    const outline = getActiveGroupings().outline!;
    expect(spy.mock.calls.at(-1)![0]).toMatchObject({ algorithm: "components", order: 3 });
    expect(outline.groups.map((group) => group.label)).toEqual(["Around README.md"]);
    expect(outline.membership.has("main")).toBe(false);
  });
});

describe("groupingVocabularyFor", () => {
  it("reads the key vocabulary off the brain, once per topology version", () => {
    const vocabulary = groupingVocabularyFor(brain());
    expect(vocabulary.fields.map((entry) => entry.field)).toEqual(["community", "kind"]);
    expect(vocabulary.folder).toEqual({ pathField: "source_file", folderCount: 2 });
    expect(groupingVocabularyFor(brain())).toBe(vocabulary);
  });
});

describe("useActiveGroupings", () => {
  it("never runs Louvain during render: the result lands after the render, off the render path", async () => {
    vi.useFakeTimers();
    setLiveGrouping({ keys: [{ kind: "algorithm", algorithm: "louvain" }] });
    const spy = vi.spyOn(groupingAlgorithmTasks, "runGroupingAlgorithm");
    const { result } = renderHook(() => useActiveGroupings());
    expect(spy).not.toHaveBeenCalled();
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(spy).toHaveBeenCalled();
    expect(result.current.outline?.groups.length).toBeGreaterThan(0);
  });

  it("follows the Grouping lines and ignores unrelated query writes", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useActiveGroupings());
    await act(async () => {
      setLiveGrouping({ keys: [{ kind: "folder" }] });
      await vi.runAllTimersAsync();
    });
    const withFolder = result.current;
    expect(withFolder.outline?.groups.map((group) => group.label)).toEqual(["docs", "src"]);

    await act(async () => {
      useNamedQueryStore.getState().upsert({
        id: "p",
        handle: "p",
        producer: { kind: "pipeline", source: byKind("code"), effectors: [] },
      });
      await vi.runAllTimersAsync();
    });
    expect(result.current).toBe(withFolder);

    await act(async () => {
      setGroupingFlag(result.current.outline!.queryId, "outline", false);
      await vi.runAllTimersAsync();
    });
    expect(result.current.outline).toBeUndefined();
    expect(result.current.arrange?.groups).toHaveLength(2);
  });

  it("recomputes when nodes arrive", async () => {
    vi.useFakeTimers();
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    const { result } = renderHook(() => useActiveGroupings());
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    await act(async () => {
      await useGraphStore.getState().ingest(
        { nodes: [{ id: "c", label: "c.ts", type: "code", properties: { source_file: "lib/c.ts" } }], links: [] },
        { sourceId: "sample" }
      );
      await vi.runAllTimersAsync();
    });
    expect(result.current.outline?.membership.has("c")).toBe(true);
  });
});
