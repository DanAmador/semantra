// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getActiveGroupings } from "./activeGroupings";
import { useActiveGroupings } from "./useActiveGroupings";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { setLiveGrouping } from "@/entities/query/command/groupingCommands";
import { handleTraversalCommand } from "@/entities/query/command/traversalCommandHandler";
import { queryResultRegistry, registerProducerResult } from "@/entities/query/lib/queryResultRegistryStore";
import { all, byKind, byQueryResult } from "@/entities/query/model/derivedQuery";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * A Grouping by query lines follows a person's query lines and their results: a line added, switched
 * off or on, reordered, or its result worked out again recomputes it with no topology change. A
 * Grouping with no `queries` key is not recomputed by any of it.
 */

const PAYLOAD = {
  nodes: [
    { id: "main", label: "main.ts", type: "code", properties: { source_file: "src/main.ts" } },
    { id: "a", label: "a.ts", type: "code", properties: { source_file: "src/a.ts" } },
    { id: "b", label: "b.ts", type: "code", properties: { source_file: "src/b.ts" } },
    { id: "readme", label: "README.md", type: "document", properties: { source_file: "docs/README.md" } },
    { id: "guide", label: "guide.md", type: "document", properties: { source_file: "docs/guide.md" } },
  ],
  links: [],
};

const line = (id: string, patch: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  origin: "user",
  action: "highlight",
  producer: { kind: "pipeline", source: byKind("code"), effectors: [] },
  ...patch,
});

/** Lines a person makes by writing a condition: pipelines, which register no result and are walked live. */
const code = (patch: Partial<NamedQuery> = {}) => line("code", patch);
const docs = (patch: Partial<NamedQuery> = {}) =>
  line("docs", { producer: { kind: "pipeline", source: byKind("document"), effectors: [] }, ...patch });
const everything = (id: string, patch: Partial<NamedQuery> = {}) =>
  line(id, { producer: { kind: "pipeline", source: all(), effectors: [] }, ...patch });

/** A line whose nodes come from the result registry (a union, a remote query), held as running it would. */
const registered = (id: string): NamedQuery =>
  line(id, { producer: { kind: "compound", op: "union", children: [] } });
const hold = (query: NamedQuery, ...nodeIds: string[]) =>
  registerProducerResult({ kind: "pipeline", resultId: resultIdForNamedQuery(query), nodeIds: new Set(nodeIds) });

const setLines = (...lines: NamedQuery[]) => {
  const groupings = useNamedQueryStore.getState().queries.filter((query) => query.producer.kind === "grouping");
  useNamedQueryStore.setState({ queries: [...groupings, ...lines] });
};

const groupIds = (active: ReturnType<typeof getActiveGroupings>) => active.outline?.groups.map((group) => group.id);

beforeEach(async () => {
  vi.useRealTimers();
  queryResultRegistry.clear();
  useNamedQueryStore.getState().clear();
  useGraphStore.setState({ brain: createGraphologyBrain() });
  useGraphStore.getState().resetScene();
  await useGraphStore.getState().ingest(PAYLOAD, { sourceId: "sample" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  queryResultRegistry.clear();
});

describe("getActiveGroupings with a queries key", () => {
  it("makes a Group of each enabled query line that is not a hide, a Grouping or a folder", () => {
    const union = registered("union");
    union.label = "union";
    const off = everything("off", { enabled: false });
    const hide = everything("hide", { action: "hide" });
    const folder = everything("folder", { role: "group" });
    const system = everything("system", { origin: "system" });
    hold(union, "readme");
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    setLines(code({ label: "code" }), off, union, hide, folder, system);
    const active = getActiveGroupings();
    expect(active.outline?.spec.keys).toEqual([{ kind: "queries" }]);
    expect(active.outline!.groups.map((group) => [group.id, group.label, group.memberCount])).toEqual([
      ["query:code", "code", 3],
      ["query:union", "union", 1],
      ["query:none", "In no query", 1],
    ]);
  });

  it("holds the nodes of a line made by writing a condition (applyEffect), which registers no result", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    await handleTraversalCommand({
      family: "traversal",
      kind: "applyEffect",
      action: "highlight",
      source: byKind("code"),
      effectors: [],
      label: "",
    });
    const written = useNamedQueryStore.getState().queries.find((query) => query.producer.kind === "pipeline")!;
    expect(written.handle.startsWith("autogen_")).toBe(true);
    expect(queryResultRegistry.get(resultIdForNamedQuery(written))).toBeUndefined();

    const active = getActiveGroupings();
    const [group] = active.outline!.groups;
    expect(group).toMatchObject({ id: `query:${written.id}`, memberCount: 3 });
    // Named after what it asks, not its machinery handle.
    expect(group!.label).not.toMatch(/^autogen_/);
    expect(group!.label.toLowerCase()).toContain("code");
    expect(active.outline!.membership.get("a")).toEqual([`query:${written.id}`]);
    expect(active.outline!.membership.get("readme")).toEqual(["query:none"]);
  });

  it("labels a line by its label, else its text, else a typed handle, else its id", () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    setLines(
      everything("typed"),
      code({ label: "  My code  " }),
      docs({ handle: "autogen_abc" }),
    );
    const labels = Object.fromEntries(getActiveGroupings().outline!.groups.map((group) => [group.id, group.label]));
    expect(labels["query:code"]).toBe("My code");
    expect(labels["query:docs"]).not.toMatch(/^autogen_/);
    expect(labels["query:docs"]).toMatch(/document/i);
  });
});

describe("useActiveGroupings with a queries key", () => {
  const mount = async () => {
    vi.useFakeTimers();
    const hook = renderHook(() => useActiveGroupings());
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    return hook;
  };
  const settle = async (change: () => void | Promise<void>) => {
    await act(async () => {
      await change();
      await vi.runAllTimersAsync();
    });
  };

  it("recomputes on a line added, switched, reordered, re-run or renamed, and on new nodes", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    setLines(code());
    const { result } = await mount();
    expect(groupIds(result.current)).toEqual(["query:code", "query:none"]);

    // Added.
    await settle(() => setLines(code(), docs()));
    expect(groupIds(result.current)).toEqual(["query:code", "query:docs"]);

    // Reordered: the Groups list in line order, and the newest line holding a node wins.
    await settle(() => setLines(docs(), code()));
    expect(groupIds(result.current)).toEqual(["query:docs", "query:code"]);
    await settle(() => setLines(docs(), code(), everything("all")));
    expect(groupIds(result.current)).toEqual(["query:all"]);
    expect(result.current.outline?.membership.get("readme")).toEqual(["query:all"]);
    await settle(() => setLines(everything("all"), docs(), code()));
    expect(groupIds(result.current)).toEqual(["query:docs", "query:code"]);
    expect(result.current.outline?.membership.get("readme")).toEqual(["query:docs"]);

    // Switched off, then on.
    await settle(() => setLines(everything("all", { enabled: false }), docs(), code()));
    expect(groupIds(result.current)).toEqual(["query:docs", "query:code"]);
    await settle(() => setLines(docs(), code()));

    // A line renamed.
    await settle(() => setLines(docs(), code({ label: "Renamed" })));
    expect(result.current.outline?.groups.find((group) => group.id === "query:code")?.label).toBe("Renamed");

    // A registry line's result worked out again, the line itself untouched.
    const union = registered("union");
    hold(union, "b");
    await settle(() => setLines(docs(), code({ label: "Renamed" }), union));
    expect(result.current.outline?.membership.get("b")).toEqual(["query:union"]);
    await settle(() => hold(union, "b", "a"));
    expect(result.current.outline?.membership.get("a")).toEqual(["query:union"]);

    // New nodes: a pipeline line holds them, with no query change at all.
    await settle(async () => {
      await useGraphStore.getState().ingest(
        { nodes: [{ id: "z", label: "z.ts", type: "code", properties: { source_file: "src/z.ts" } }], links: [] },
        { sourceId: "sample" }
      );
    });
    expect(result.current.outline?.membership.get("z")).toEqual(["query:code"]);
  });

  it("does not recompute a Grouping with no queries key on any of it", async () => {
    setLiveGrouping({ keys: [{ kind: "folder" }] });
    setLines(code());
    const { result } = await mount();
    const folder = result.current;
    expect(folder.outline?.groups.map((group) => group.id)).toEqual(["folder:src", "other:0"]);

    await settle(() => setLines(code(), docs()));
    expect(result.current).toBe(folder);
    await settle(() => setLines(code({ enabled: false }), docs()));
    expect(result.current).toBe(folder);
    const union = registered("union");
    await settle(() => {
      setLines(code(), union);
      hold(union, "main", "a");
    });
    expect(result.current).toBe(folder);
    await settle(() => queryResultRegistry.clear());
    expect(result.current).toBe(folder);
  });

  it("does not recompute a queries Grouping on a registry write that changes nothing it reads", async () => {
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    setLines(code());
    const { result } = await mount();
    const first = result.current;
    // A hide line is no Group, so its result is none of the Grouping's business.
    const hide = registered("hide");
    hide.action = "hide";
    await settle(() => {
      setLines(code(), hide);
      hold(hide, "a");
    });
    expect(result.current).toBe(first);
  });

  it("does not recompute on a query-store write when a line reading another result (@handle) is unchanged", async () => {
    const base = registered("base");
    hold(base, "main", "a");
    const reads = line("reads", {
      producer: {
        kind: "pipeline",
        source: { kind: "and", sources: [byQueryResult(resultIdForNamedQuery(base)), byKind("code")] },
        effectors: [],
      },
    });
    setLiveGrouping({ keys: [{ kind: "queries" }] });
    setLines(base, reads);
    const { result } = await mount();
    const first = result.current;
    expect(first.outline?.membership.get("a")).toEqual(["query:reads"]);

    // Every named-query-store write works the @handle line out again, to a new Set of the same
    // members: a selection click is one such write.
    await settle(() => setLines(base, reads));
    await settle(() => setLines(base, reads));
    expect(result.current).toBe(first);
  });
});
