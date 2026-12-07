import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The network edge. The structural seams, restoreScene and the stores are real.
const { runNamedQuery } = vi.hoisted(() => ({ runNamedQuery: vi.fn() }));
vi.mock("@/entities/query/lib/runNamedQuery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/entities/query/lib/runNamedQuery")>()),
  runNamedQuery,
}));

import {
  __resetApplyQuerySnapshotForTest,
  applyQuerySnapshot,
  captureQueryAtRest,
} from "./applyQuerySnapshot";

import { byId } from "@/entities/query/model/derivedQuery";
import type { NamedQuery, NamedQueryStatus } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { upsertTransientSystemQuery } from "@/features/interaction/lib/upsertTransientSystemQuery";
import { selectNode } from "@/features/interaction/state/selectionActions";
import { SELECTION_SINGLETON_ID } from "@/features/interaction/state/selectionLayerCommands";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";

const spawnSubgraph = vi.fn(async () => {});
const despawnSubgraph = vi.fn();

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const remote = (id: string, overrides: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  label: `Lookup ${id}`,
  origin: "user",
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "wikidata",
      sourceName: "Wikidata",
      operation: {
        kind: "lookup",
        entity: { id: `Q-${id}`, label: id },
        depth: 1,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      },
    },
  },
  ...overrides,
});

const cached = (enabled = true): NamedQueryStatus => ({
  enabled,
  count: 1,
  materializations: [{ sourceId: "wikidata", payload: { nodes: [{ id: "n" }], links: [] } as never }],
});

const ids = () => useNamedQueryStore.getState().queries.map((query) => query.id);
const byIdOf = (id: string) => useNamedQueryStore.getState().queries.find((query) => query.id === id);

beforeEach(() => {
  useSceneDataSourceStore.setState({ spawnSubgraph, despawnSubgraph });
  runNamedQuery.mockImplementation(async (query: NamedQuery) => {
    useNamedQueryStore.getState().setStatus(query.handle, { state: "done", ...cached() });
    return { resultId: `named:${query.id}`, count: 1 };
  });
});

afterEach(() => {
  __resetApplyQuerySnapshotForTest();
  useNamedQueryStore.getState().clear();
  useQueryRunStore.setState({ runningHandles: {} });
  useSelectionStore.getState().clear("all");
  vi.clearAllMocks();
});

describe("applyQuerySnapshot", () => {
  it("touches only the queries it is given: selection and collapse machinery are never removed or resurrected", async () => {
    const lookup = remote("a");
    useNamedQueryStore.getState().upsert(lookup);
    selectNode("n1");
    upsertTransientSystemQuery({
      id: "collapse:hub",
      slugBase: "collapse_hide_hub",
      label: "Collapsed neighbors",
      action: "hide",
      target: "both",
      enabled: true,
      source: byId(["x"]),
    });

    await applyQuerySnapshot([{ id: "a", state: undefined }]);

    expect(ids()).toEqual([SELECTION_SINGLETON_ID, "collapse:hub"]);
  });

  it("brings a removed query back from its remembered result, without fetching it again", async () => {
    const lookup = remote("a");

    await applyQuerySnapshot([{ id: "a", state: { query: lookup, statuses: { a: cached() } } }]);

    expect(ids()).toEqual(["a"]);
    expect(useNamedQueryStore.getState().status.a?.materializations).toHaveLength(1);
    expect(spawnSubgraph).toHaveBeenCalledWith("wikidata", "a", expect.anything());
    expect(runNamedQuery).not.toHaveBeenCalled();
  });

  it("fetches a returning query again only when nothing was remembered for it", async () => {
    await applyQuerySnapshot([{ id: "a", state: { query: remote("a"), statuses: {} } }]);

    expect(runNamedQuery).toHaveBeenCalledTimes(1);
    expect(ids()).toEqual(["a"]);
  });

  it("switches a query off and on through the structural seam", async () => {
    useNamedQueryStore.getState().upsert(remote("a", { enabled: true }));
    useNamedQueryStore.getState().setStatus("a", cached());

    await applyQuerySnapshot([{ id: "a", state: { query: remote("a", { enabled: false }), statuses: {} } }]);
    expect(byIdOf("a")?.enabled).toBe(false);
    expect(despawnSubgraph).toHaveBeenCalledWith("wikidata", "a");

    await applyQuerySnapshot([{ id: "a", state: { query: remote("a", { enabled: true }), statuses: {} } }]);
    expect(byIdOf("a")?.enabled).toBe(true);
    expect(spawnSubgraph).toHaveBeenCalledWith("wikidata", "a", expect.anything());
    expect(runNamedQuery).not.toHaveBeenCalled();
  });

  it("toggles a hide with a plain on/off flip, never a fetch", async () => {
    const hide: NamedQuery = {
      id: "hide:1",
      handle: "hidden_a",
      role: "selection",
      origin: "user",
      action: "hide",
      enabled: true,
      producer: { kind: "pipeline", source: byId(["a"]), effectors: [] },
    };
    useNamedQueryStore.getState().upsert(hide);

    await applyQuerySnapshot([{ id: "hide:1", state: { query: { ...hide, enabled: false }, statuses: {} } }]);

    expect(byIdOf("hide:1")?.enabled).toBe(false);
    expect(runNamedQuery).not.toHaveBeenCalled();
  });

  it("makes every query-list change before the caller awaits, so the caller can fence exactly that write", async () => {
    const gate = deferred();
    spawnSubgraph.mockImplementationOnce(() => gate.promise);
    useNamedQueryStore.getState().upsert(remote("gone"));
    useNamedQueryStore.getState().upsert(remote("off", { enabled: false }));
    useNamedQueryStore.getState().setStatus("off", cached(false));

    const done = applyQuerySnapshot([
      { id: "gone", state: undefined },
      { id: "off", state: { query: remote("off", { enabled: true }), statuses: {} } },
      { id: "back", state: { query: remote("back"), statuses: { back: cached() } } },
    ]);

    // Nothing awaited yet: the list already reads as the target.
    expect(ids()).toEqual(["off", "back"]);
    expect(byIdOf("off")?.enabled).toBe(true);

    gate.resolve();
    await done;
  });

  it("wraps its writes in the caller's fence", async () => {
    const fenced: string[][] = [];
    const mutate = (write: () => void) => {
      write();
      fenced.push(ids());
    };
    useNamedQueryStore.getState().upsert(remote("a"));

    await applyQuerySnapshot([{ id: "a", state: undefined }], { mutate });

    expect(fenced[0]).toEqual([]);
  });

  it("leaves a returning query alone if the user switches it off before its result is respawned", async () => {
    const gate = deferred();
    spawnSubgraph.mockImplementationOnce(() => gate.promise);

    const done = applyQuerySnapshot([
      { id: "first", state: { query: remote("first"), statuses: { first: cached() } } },
      { id: "second", state: { query: remote("second"), statuses: { second: cached() } } },
    ]);
    useNamedQueryStore.getState().setEnabled("second", false);
    gate.resolve();
    await done;

    expect(byIdOf("second")?.enabled).toBe(false);
    expect(spawnSubgraph).not.toHaveBeenCalledWith("wikidata", "second", expect.anything());
  });

  it("removing a query whose fetch is still in flight cleans up its result when it lands", async () => {
    const lookup = remote("a");
    useNamedQueryStore.getState().upsert(lookup);
    useNamedQueryStore.getState().setStatus("a", { state: "running", enabled: true });

    await applyQuerySnapshot([{ id: "a", state: undefined }]);
    expect(ids()).toEqual([]);
    despawnSubgraph.mockClear();

    // The fetch lands for a query that no longer exists.
    useNamedQueryStore.getState().setStatus("a", { state: "done", ...cached() });
    await settle();

    expect(ids()).toEqual([]);
    expect(despawnSubgraph).toHaveBeenCalledWith("wikidata", "a");
    expect(useNamedQueryStore.getState().status.a).toBeUndefined();
  });

  it("captures a compound's children's results with it", () => {
    const child = remote("child");
    const parent: NamedQuery = {
      id: "parent",
      handle: "parent",
      origin: "user",
      producer: { kind: "compound", op: "union", children: [child] },
    };
    const snapshot = captureQueryAtRest(parent, { parent: { count: 2 }, child: cached(), other: cached() });

    expect(Object.keys(snapshot.statuses).sort()).toEqual(["child", "parent"]);
  });
});
