import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

// The network edge only: the structural seams and the stores are real.
const { runNamedQuery } = vi.hoisted(() => ({ runNamedQuery: vi.fn() }));
vi.mock("@/entities/query/lib/runNamedQuery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/entities/query/lib/runNamedQuery")>()),
  runNamedQuery,
}));

import { useQueryDeletionStore } from "./queryDeletionStore";
import * as queryRowCommands from "./queryRowCommands";
import { collectDeletionClosure, deleteQueryRow } from "./queryRowCommands";

import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { LOOKUP_LIMIT_DEFAULT } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import {
  __resetQueryHistoryForTest,
  undo,
  useQueryHistoryStore,
} from "@/features/interaction/state/queryHistoryStore";

const query: NamedQuery = {
  id: "seed:bread",
  handle: "seedbread",
  origin: "user",
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "seed:bread",
      sourceName: "Wikidata",
      operation: {
        kind: "lookup",
        entity: { id: "Q7802", label: "Bread" },
        depth: 0,
        direction: "both",
        limit: LOOKUP_LIMIT_DEFAULT,
      },
    },
  },
};

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const spawnSubgraph = vi.fn(async () => {});
const despawnSubgraph = vi.fn();

describe("query row delete undo", () => {
  beforeEach(async () => {
    useSceneDataSourceStore.setState({ spawnSubgraph, despawnSubgraph });
    useNamedQueryStore.getState().clear();
    useQueryDeletionStore.getState().clear();
    await settle();
    __resetQueryHistoryForTest();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("Cmd+Z restores a deleted query and its cached result without re-fetching, through the one history", async () => {
    useNamedQueryStore.getState().upsert(query);
    useNamedQueryStore.getState().setStatus(query.handle, {
      enabled: true,
      materializations: [{ sourceId: "seed:bread", payload: { nodes: [], links: [] } as never }],
    });
    await settle();
    __resetQueryHistoryForTest();

    deleteQueryRow({
      id: query.id,
      type: "structural",
      badge: "lookup",
      label: "Bread",
      summary: "",
      status: "done",
      count: 0,
      nodeIds: [],
      enabled: true,
      canToggleEnabled: true,
      system: false,
      parentIds: [],
    });
    await settle();
    expect(useNamedQueryStore.getState().queries).toEqual([]);
    expect(despawnSubgraph).toHaveBeenCalledWith("seed:bread", query.id);

    expect(await undo()).toBe(true);

    // `enabled: true` is the respawn seam spelling out the absent (= on) default.
    expect(useNamedQueryStore.getState().queries).toEqual([{ ...query, enabled: true }]);
    expect(useNamedQueryStore.getState().status[query.handle]?.materializations).toHaveLength(1);
    expect(spawnSubgraph).toHaveBeenCalledWith("seed:bread", query.id, expect.anything());
    expect(runNamedQuery).not.toHaveBeenCalled();
  });

  it("has one delete-undo path: the old one-slot restore is gone and nothing else remembers the delete", async () => {
    useNamedQueryStore.getState().upsert(query);
    await settle();
    __resetQueryHistoryForTest();

    deleteQueryRow({
      id: query.id, type: "structural", badge: "lookup", label: "Bread", summary: "", status: "done",
      count: 0, nodeIds: [], enabled: true, canToggleEnabled: true, system: false, parentIds: [],
    });
    await settle();

    expect("undoLastQueryDelete" in queryRowCommands).toBe(false);
    expect(useQueryDeletionStore.getState().lastDeleted).toBeUndefined();
    expect(useQueryHistoryStore.getState().past).toHaveLength(1);
  });

  it("deletes reference and parent descendants as one cycle-safe closure, and as one undo step", async () => {
    const root: NamedQuery = { id: "root", handle: "root", producer: { kind: "pipeline", source: { kind: "all" }, effectors: [] } };
    const reference: NamedQuery = {
      id: "reference", handle: "reference", parentId: "root",
      producer: { kind: "pipeline", source: { kind: "byQueryResult", queryId: "named:root" }, effectors: [] },
    };
    const cycle: NamedQuery = { ...root, parentId: "reference" };
    const closure = collectDeletionClosure(root, [cycle, reference]);
    expect(closure.map((q) => q.id)).toEqual(["root", "reference"]);

    useNamedQueryStore.getState().setAll([root, reference]);
    await settle();
    __resetQueryHistoryForTest();

    deleteQueryRow({ id: root.id, type: "named", badge: "pipeline", label: "Root", summary: "", status: "done", count: 0, nodeIds: [], enabled: true, canToggleEnabled: true, system: false, parentIds: [] });
    await settle();
    expect(useNamedQueryStore.getState().queries).toEqual([]);
    expect(useNamedQueryStore.getState().status).toEqual({});
    expect(useQueryHistoryStore.getState().past).toHaveLength(1);
    expect(useQueryHistoryStore.getState().past[0]?.changes.map((change) => change.id)).toEqual(["root", "reference"]);
  });
});
