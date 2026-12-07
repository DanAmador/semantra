// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { walked } = vi.hoisted(() => ({ walked: { count: 0 } }));
vi.mock("@/features/scene/derivation/groupings/groupingQueryLines", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/features/scene/derivation/groupings/groupingQueryLines")>();
  return {
    ...original,
    groupingQueryLines: (...args: Parameters<typeof original.groupingQueryLines>) => {
      walked.count += 1;
      return original.groupingQueryLines(...args);
    },
  };
});

import { useLineGroupCount } from "./useLineGroupCount";

import { createGraphologyBrain } from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store";
import { setLiveGrouping, setGroupingFlag } from "@/entities/query/command/groupingCommands";
import { queryResultRegistry, registerProducerResult } from "@/entities/query/lib/queryResultRegistryStore";
import { byKind } from "@/entities/query/model/derivedQuery";
import { resultIdForNamedQuery, type NamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";

/**
 * A Grouping line that holds no switch has no engine result, so its Group count is worked out on
 * demand. For a `queries` key that count follows the query lines, not only the graph.
 */

const PAYLOAD = {
  nodes: [
    { id: "a", label: "a", type: "code", properties: {} },
    { id: "b", label: "b", type: "code", properties: {} },
    { id: "c", label: "c", type: "doc", properties: {} },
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

beforeEach(async () => {
  queryResultRegistry.clear();
  useNamedQueryStore.getState().clear();
  useGraphStore.setState({ brain: createGraphologyBrain() });
  useGraphStore.getState().resetScene();
  await useGraphStore.getState().ingest(PAYLOAD, { sourceId: "sample" });
});

afterEach(() => {
  cleanup();
  queryResultRegistry.clear();
});

const switchlessQueriesLine = () => {
  const grouping = setLiveGrouping({ keys: [{ kind: "queries" }] });
  setGroupingFlag(grouping.id, "arrange", false);
  setGroupingFlag(grouping.id, "outline", false);
  return useNamedQueryStore.getState().queries.find((query) => query.id === grouping.id) as Parameters<
    typeof useLineGroupCount
  >[0];
};

describe("useLineGroupCount for a queries line that holds no switch", () => {
  it("follows the query lines: a line added, switched off or re-run changes the count", async () => {
    const grouping = switchlessQueriesLine();
    const { result } = renderHook(() => useLineGroupCount(grouping, undefined));
    // No query line yet: every node is in "In no query".
    expect(result.current).toBe(1);

    act(() => {
      useNamedQueryStore.getState().upsert(line("code"));
    });
    expect(result.current).toBe(2);

    act(() => {
      useNamedQueryStore.getState().setEnabled("code", false);
    });
    expect(result.current).toBe(1);

    // A registry line's result worked out later, with no query write.
    const union = line("union", { producer: { kind: "compound", op: "union", children: [] } });
    act(() => {
      useNamedQueryStore.getState().upsert(union);
    });
    expect(result.current).toBe(1);
    act(() => {
      registerProducerResult({
        kind: "pipeline",
        resultId: resultIdForNamedQuery(union),
        nodeIds: new Set(["c"]),
      });
    });
    expect(result.current).toBe(2);
  });

  it("works the query lines out again only when something they come from changed", () => {
    const grouping = switchlessQueriesLine();
    const { result, rerender } = renderHook(() => useLineGroupCount(grouping, undefined));
    expect(result.current).toBe(1);
    const afterMount = walked.count;
    // Renders with nothing changed do no work.
    rerender();
    rerender();
    expect(walked.count).toBe(afterMount);

    // A line added is new work, and the count follows it.
    act(() => {
      useNamedQueryStore.getState().upsert(line("code"));
    });
    expect(result.current).toBe(2);
    const afterAdd = walked.count;
    expect(afterAdd).toBeGreaterThan(afterMount);
    rerender();
    expect(walked.count).toBe(afterAdd);

    // So is a result that lands with no query write.
    act(() => {
      registerProducerResult({ kind: "pipeline", resultId: "elsewhere", nodeIds: new Set(["c"]) });
    });
    rerender();
    expect(walked.count).toBeGreaterThan(afterAdd);
  });
});
