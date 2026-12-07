import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

// The network edge. Everything above it is the real code: runQueryCommand, the
// structural seams, deleteQueryRow, the timeline player, selection, the stores.
const { runNamedQuery } = vi.hoisted(() => ({ runNamedQuery: vi.fn() }));
vi.mock("@/entities/query/lib/runNamedQuery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/entities/query/lib/runNamedQuery")>()),
  runNamedQuery,
}));

import {
  QUERY_HISTORY_LIMIT,
  __resetQueryHistoryForTest,
  redo,
  undo,
  useQueryHistoryStore,
} from "./queryHistoryStore";

import { upsertQueryAction } from "@/entities/query/command/actionBindingCommands";
import { setLiveGrouping, groupingQueries, setFold, setGroupingFlag } from "@/entities/query/command/groupingCommands";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { byId } from "@/entities/query/model/derivedQuery";
import type { GroupingFold, GroupingKey } from "@/entities/query/model/grouping";
import { isLiveGrouping } from "@/entities/query/model/groupingIds";
import { liveGroupingQuery } from "@/entities/query/model/liveGrouping";
import type { NamedQuery, NamedQueryStatus } from "@/entities/query/model/namedQuery";
import type { QuerySequence } from "@/entities/query/model/querySequence";
import { LOOKUP_LIMIT_DEFAULT, type QueryProposal } from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useQueryRunStore } from "@/entities/query/store/queryRunStore";
import { useSceneDataSourceStore } from "@/entities/source/sceneDataSourceStore";
import { hydrateWorkspace } from "@/entities/workspace/workspaceDoc";
import { hideSelectedNodes } from "@/features/interaction/lib/hideSelection";
import { upsertTransientSystemQuery } from "@/features/interaction/lib/upsertTransientSystemQuery";
import { clearSelection, selectNode } from "@/features/interaction/state/selectionActions";
import { SELECTION_SINGLETON_ID } from "@/features/interaction/state/selectionLayerCommands";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { __resetFrameOwnershipForTest } from "@/features/scene/camera/resultFraming";
import { deleteQueryRow } from "@/features/scene/query-explorer/registry/queryRowCommands";
import type { QueryListItem } from "@/features/scene/query-explorer/registry/useQueryRegistry";
import { setStructuralEnabled } from "@/features/scene/query-explorer/structuralQueryControls";
import { __resetPlayerTokenForTest, goToBlock } from "@/features/scene/sequence/sequencePlayer";
import { editGroupingKeys } from "@/features/shell/console/groupingLineEdit";

const spawnSubgraph = vi.fn(async () => {});
const despawnSubgraph = vi.fn();

/** Lets the history's same-tick batch close, and any async tail run. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

const cached = (enabled = true): NamedQueryStatus => ({
  enabled,
  count: 1,
  materializations: [{ sourceId: "wikidata", payload: { nodes: [{ id: "n" }], links: [] } as never }],
});

/** What a run landing writes (the real `runNamedQuery`'s terminal `setStatus`). */
const land = (query: NamedQuery) => {
  useNamedQueryStore.getState().setStatus(query.handle, { state: "done", ...cached() });
  return { resultId: `named:${query.id}`, count: 1 };
};

const lookupProposal = (entityId: string, label: string): QueryProposal => ({
  canonicalText: `find ${label} (${entityId}) depth 1`,
  explanation: label,
  unresolved: [],
  warnings: [],
  plan: {
    kind: "remote",
    connectorId: "wikidata",
    sourceId: "wikidata",
    sourceName: "Wikidata",
    operation: {
      kind: "lookup",
      entity: { id: entityId, label },
      depth: 1,
      direction: "both",
      limit: LOOKUP_LIMIT_DEFAULT,
    },
  },
});

/** The palette's one-Enter lookup, through the real single dispatcher. */
const oneEnter = (entityId: string, label: string) =>
  runQueryCommand({ family: "remote", proposal: lookupProposal(entityId, label) });

const remote = (id: string, overrides: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  label: id,
  origin: "user",
  producer: {
    kind: "remote",
    plan: {
      kind: "remote",
      connectorId: "wikidata",
      sourceId: "wikidata",
      sourceName: "Wikidata",
      operation: { kind: "lookup", entity: { id: `Q-${id}`, label: id }, depth: 1, direction: "both", limit: LOOKUP_LIMIT_DEFAULT },
    },
  },
  ...overrides,
});

const pipeline = (id: string, overrides: Partial<NamedQuery> = {}): NamedQuery => ({
  id,
  handle: id,
  label: id,
  origin: "user",
  producer: { kind: "pipeline", source: byId([`${id}-n`]), effectors: [] },
  ...overrides,
});

/** Two blocks over the same two queries: block 0 shows `a`, block 1 shows `b`. */
const timeline: QuerySequence = {
  id: "seq",
  title: "Tour",
  blocks: [
    { id: "b0", enables: ["a"] },
    { id: "b1", enables: ["b"] },
  ],
};

/** Workspace state that exists before the session's first recorded step. */
const seed = async (queries: NamedQuery[], statuses: Record<string, NamedQueryStatus> = {}) => {
  useNamedQueryStore.setState({ queries, status: statuses });
  await settle();
  __resetQueryHistoryForTest();
};

const ids = () => useNamedQueryStore.getState().queries.map((query) => query.id);
const enabled = (id: string) =>
  useNamedQueryStore.getState().queries.find((query) => query.id === id)?.enabled !== false;
const past = () => useQueryHistoryStore.getState().past;
const future = () => useQueryHistoryStore.getState().future;
const lastToast = () => toast.mock.calls.at(-1) as [string, { action?: { label: string; onClick: () => void } }?];

const row = (id: string): QueryListItem =>
  ({
    id,
    type: "named",
    badge: "pipeline",
    label: id,
    summary: "",
    status: "done",
    count: 0,
    nodeIds: [],
    enabled: true,
    canToggleEnabled: true,
    system: false,
    parentIds: [],
  }) as QueryListItem;

beforeEach(() => {
  useSceneDataSourceStore.setState({ spawnSubgraph, despawnSubgraph });
  runNamedQuery.mockImplementation(async (query: NamedQuery) => land(query));
});

afterEach(async () => {
  useNamedQueryStore.getState().clear();
  useQueryRunStore.setState({ runningHandles: {} });
  useSelectionStore.getState().clear("all");
  __resetPlayerTokenForTest();
  __resetFrameOwnershipForTest();
  await settle();
  __resetQueryHistoryForTest();
  vi.clearAllMocks();
});

describe("one user action is one step", () => {
  it("a one-Enter lookup is one step, and one Cmd+Z removes it and its result", async () => {
    await oneEnter("Q7186", "Marie Curie");
    await settle();
    expect(past()).toHaveLength(1);
    const [id] = ids();

    expect(await undo()).toBe(true);

    expect(ids()).toEqual([]);
    expect(despawnSubgraph).toHaveBeenCalledWith("wikidata", id);
    expect(lastToast()[0]).toBe("Undid: Marie Curie");
  });

  it("several lookups kicked off together (E on a multi-selection) are one step", async () => {
    await Promise.all([oneEnter("Q1", "Ada"), oneEnter("Q2", "Alan"), oneEnter("Q3", "Grace")]);
    await settle();
    expect(past()).toHaveLength(1);

    await undo();

    expect(ids()).toEqual([]);
    expect(lastToast()[0]).toBe("Undid: Ada, plus 2 more");
  });

  it("deleting a query with dependents (compound delete) is one step; one undo restores all of it, one redo removes it again", async () => {
    const root = pipeline("root");
    const dependent = pipeline("dependent", {
      parentId: "root",
      producer: { kind: "pipeline", source: { kind: "byQueryResult", queryId: "named:root" }, effectors: [] },
    });
    await seed([root, dependent]);

    deleteQueryRow(row("root"));
    await settle();
    expect(ids()).toEqual([]);
    expect(past()).toHaveLength(1);

    await undo();
    expect(ids()).toEqual(["root", "dependent"]);
    // Restored parent-first, so the dangling-reference guard never fired on the dependent.
    expect(useNamedQueryStore.getState().status.dependent?.error).toBeUndefined();

    await redo();
    expect(ids()).toEqual([]);
  });

  it("add, toggle and delete each undo and redo", async () => {
    await oneEnter("Q7186", "Marie Curie");
    await settle();
    const [id] = ids();

    await setStructuralEnabled(id!, false);
    await settle();
    deleteQueryRow({ ...row(id!), type: "structural" });
    await settle();
    expect(past()).toHaveLength(3);

    await undo(); // the delete
    expect(ids()).toEqual([id]);
    expect(enabled(id!)).toBe(false);
    await undo(); // the toggle
    expect(enabled(id!)).toBe(true);
    await undo(); // the add
    expect(ids()).toEqual([]);

    await redo();
    expect(ids()).toEqual([id]);
    await redo();
    expect(enabled(id!)).toBe(false);
    await redo();
    expect(ids()).toEqual([]);
    // Every restore came from the remembered result: one fetch, the original one.
    expect(runNamedQuery).toHaveBeenCalledTimes(1);
  });

  // Scene chrome R21: the live Group by is a system line (one of Scene Queries' automatic rows), and still undoable.
  it("a key change on the live Group by records one step, and undoes and redoes", async () => {
    const upsertLive = (keys: GroupingKey[]) =>
      useNamedQueryStore.getState().upsert(liveGroupingQuery({ keys }, new Set()));
    const keysOf = () =>
      groupingQueries(useNamedQueryStore.getState().queries)
        .find(isLiveGrouping)
        ?.producer.keys.map((key) => key.kind);
    upsertLive([{ kind: "folder" }]);
    await settle();
    upsertLive([{ kind: "algorithm", algorithm: "louvain" }]);
    await settle();
    expect(past()).toHaveLength(2);

    await undo();
    expect(keysOf()).toEqual(["folder"]);
    await redo();
    expect(keysOf()).toEqual(["algorithm"]);
  });

  // #211: a key picked, or a second key nested, edits the line in place.
  it("a Grouping line's key edits each undo and redo; its switches are not steps", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    await settle();
    const byKind: GroupingKey = { kind: "field", field: "kind" };
    const bySize: GroupingKey = { kind: "number", number: { of: "field", field: "size" } };
    const keysOf = () => groupingQueries(useNamedQueryStore.getState().queries)[0]?.producer.keys.map((key) => key.kind);
    const labelOf = () => groupingQueries(useNamedQueryStore.getState().queries)[0]?.label;

    editGroupingKeys(line.id, [byKind]);
    await settle();
    editGroupingKeys(line.id, [byKind, bySize]);
    await settle();
    setGroupingFlag(line.id, "arrange", false);
    await settle();
    expect(past()).toHaveLength(3);

    await undo(); // the nesting
    expect(keysOf()).toEqual(["field"]);
    expect(labelOf()).toBe("group by kind");
    expect(lastToast()[0]).toMatch(/^Undid: group by kind/);
    await undo(); // the key
    expect(keysOf()).toEqual(["folder"]);
    expect(labelOf()).toBe("group by folder");
    // The switch flipped after the edits stays as it is.
    expect(groupingQueries(useNamedQueryStore.getState().queries)[0]?.producer.arrange).toBe(false);

    await redo();
    await redo();
    expect(keysOf()).toEqual(["field", "number"]);
    expect(ids()).toEqual([line.id]);
  });

  // The fold (how far the line folds its Groups into their hubs) is saved with the line, so it is a step.
  it("a fold set through the Grouping command is one step, and undo and redo bring back each fold", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    await settle();
    const foldOf = () => groupingQueries(useNamedQueryStore.getState().queries)[0]?.producer.fold;
    const setFoldTo = (fold: GroupingFold | null) =>
      runQueryCommand({ family: "grouping", kind: "setFold", id: line.id, fold });
    expect(past()).toHaveLength(1);

    await setFoldTo({ layer: 1 });
    await settle();
    expect(past()).toHaveLength(2);
    await setFoldTo({ layer: 2, open: ["g"] });
    await settle();
    expect(past()).toHaveLength(3);
    // The same fold again is no write, so no step.
    await setFoldTo({ layer: 2, open: ["g"] });
    await settle();
    expect(past()).toHaveLength(3);

    await undo();
    expect(foldOf()).toEqual({ layer: 1 });
    await undo();
    expect(foldOf()).toBeUndefined();
    expect("fold" in groupingQueries(useNamedQueryStore.getState().queries)[0]!.producer).toBe(false);
    expect(past()).toHaveLength(1);

    await redo();
    await redo();
    expect(foldOf()).toEqual({ layer: 2, open: ["g"] });
    expect(ids()).toEqual([line.id]);
  });

  // 090: Undo and Redo name a fold step by what it did, not by the line's "group by folder" label.
  it("the toast names a fold step by the fold it undid or redid", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    await settle();
    const setFoldTo = (fold: GroupingFold | null) =>
      runQueryCommand({ family: "grouping", kind: "setFold", id: line.id, fold });
    await setFoldTo({ layer: 1 });
    await settle();
    await setFoldTo({ layer: 2 });
    await settle();
    await setFoldTo({ layer: 1 });
    await settle();
    await setFoldTo({ layer: 1, open: ["g"] });
    await settle();
    await setFoldTo({ layer: 1, shut: ["g"] });
    await settle();

    await undo();
    expect(lastToast()[0]).toBe("Undid: collapse a Group");
    await undo();
    expect(lastToast()[0]).toBe("Undid: expand a Group");
    await undo();
    expect(lastToast()[0]).toBe("Undid: expand a layer");
    await undo();
    expect(lastToast()[0]).toBe("Undid: collapse a layer");
    await redo();
    expect(lastToast()[0]).toBe("Redid: collapse a layer");
    await redo();
    expect(lastToast()[0]).toBe("Redid: expand a layer");
    await redo();
    expect(lastToast()[0]).toBe("Redid: expand a Group");
    await redo();
    expect(lastToast()[0]).toBe("Redid: collapse a Group");
    // A step that is not a fold still reads as the line's own label.
    for (let n = 0; n < 6; n += 1) await undo();
    expect(lastToast()[0]).toBe("Undid: group by folder");
  });

  it("an unfold is a step too, and undo folds again", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setFold(line.id, { layer: 1, shut: ["g"] });
    await settle();
    setFold(line.id, null);
    await settle();
    expect(past()).toHaveLength(2);

    await undo();
    expect(groupingQueries(useNamedQueryStore.getState().queries)[0]?.producer.fold).toEqual({
      layer: 1,
      shut: ["g"],
    });
  });

  it("a regroup clears the fold, and undoing the regroup brings the fold back with the keys", async () => {
    const line = setLiveGrouping({ keys: [{ kind: "folder" }] });
    setFold(line.id, { layer: 2, shut: ["g"] });
    await settle();
    setLiveGrouping({ keys: [{ kind: "field", field: "community" }] });
    await settle();
    const live = () => groupingQueries(useNamedQueryStore.getState().queries)[0]!.producer;
    expect(live().fold).toBeUndefined();

    await undo();
    expect(live().keys.map((key) => key.kind)).toEqual(["folder"]);
    expect(live().fold).toEqual({ layer: 2, shut: ["g"] });

    await redo();
    expect(live().keys.map((key) => key.kind)).toEqual(["field"]);
    expect(live().fold).toBeUndefined();
  });

  it("H (hide the selected nodes) is one step, and undo shows them again", async () => {
    hideSelectedNodes(["a", "b"]);
    await settle();
    expect(past()).toHaveLength(1);

    await undo();
    expect(useNamedQueryStore.getState().queries.some((q) => q.action === "hide")).toBe(false);
    await redo();
    expect(useNamedQueryStore.getState().queries.some((q) => q.action === "hide")).toBe(true);
  });
});

describe("machinery never becomes a step (C1)", () => {
  it("a node click (selection) is not a step: Cmd+Z after it undoes the previous query change", async () => {
    await oneEnter("Q7186", "Marie Curie");
    await settle();

    selectNode("n1");
    await settle();
    selectNode("n2", "add");
    await settle();
    clearSelection();
    await settle();
    expect(past()).toHaveLength(1);

    await undo();

    expect(ids()).toEqual([SELECTION_SINGLETON_ID]);
    expect(lastToast()[0]).toBe("Undid: Marie Curie");
  });

  it("collapse and cleanup queries (transient system) are not steps, and undo never touches them", async () => {
    await oneEnter("Q7186", "Marie Curie");
    await settle();

    upsertTransientSystemQuery({
      id: "collapse:hub",
      slugBase: "collapse_hide_hub",
      label: "Collapsed neighbors",
      action: "hide",
      target: "both",
      enabled: false,
      source: byId(["a"]),
    });
    await settle();
    useNamedQueryStore.getState().setEnabled("collapse:hub", true);
    await settle();
    expect(past()).toHaveLength(1);

    await undo();
    expect(ids()).toEqual(["collapse:hub"]);
    expect(enabled("collapse:hub")).toBe(true);
  });

  it("the composer's live preview is not a step", async () => {
    useNamedQueryStore.getState().upsert({
      id: "preview:1",
      handle: "autogen_preview1",
      label: "Preview",
      producer: { kind: "pipeline", source: byId(["a"]), effectors: [] },
    });
    upsertQueryAction({ queryId: "preview:1", action: "highlight", enabled: true, origin: "system", transient: true });
    await settle();
    useNamedQueryStore.getState().removeByHandle("autogen_preview1");
    await settle();

    expect(past()).toEqual([]);
  });

  it("a query that arrives switched off (the demo tour installing its beats) is not a step", async () => {
    useNamedQueryStore.getState().upsert(remote("beat1", { enabled: false }));
    useNamedQueryStore.getState().upsert(remote("beat2", { enabled: false }));
    await settle();

    expect(past()).toEqual([]);
  });

  it("a run landing (status only) is not a step", async () => {
    await seed([remote("a")]);
    useNamedQueryStore.getState().setStatus("a", { state: "done", ...cached() });
    await settle();

    expect(past()).toEqual([]);
  });

  it("opening a workspace (a shared link, a restore) is not a step, and forgets the old workspace's steps", async () => {
    await oneEnter("Q7186", "Marie Curie");
    await settle();
    expect(past()).toHaveLength(1);

    await hydrateWorkspace({ version: 1, sources: [], namedQueries: [pipeline("shared1"), pipeline("shared2")] });
    await settle();

    expect(past()).toEqual([]);
    expect(await undo()).toBe(false);
    expect(ids()).toEqual(["shared1", "shared2"]);
  });
});

describe("timeline visits are navigation, not steps", () => {
  it("a block visit records nothing; Cmd+Z after it undoes the user's last edit, not the visit", async () => {
    await seed([remote("a", { enabled: true }), remote("b", { enabled: false })], { a: cached(), b: cached(false) });
    await oneEnter("Q7186", "Marie Curie");
    await settle();

    await goToBlock(timeline, 1);
    await settle();
    expect(enabled("a")).toBe(false);
    expect(enabled("b")).toBe(true);
    expect(past()).toHaveLength(1);

    await undo();

    expect(ids()).toEqual(["a", "b"]);
    expect(enabled("a")).toBe(false);
    expect(enabled("b")).toBe(true);
  });
});

describe("undo and redo never overlap or record themselves (C2)", () => {
  it("a second Cmd+Z while the first is still restoring is ignored instead of replaying the same step twice", async () => {
    await seed([remote("a", { enabled: true })], { a: cached() });
    await oneEnter("Q7186", "Marie Curie");
    await settle();
    await setStructuralEnabled("a", false);
    await settle();
    expect(past()).toHaveLength(2);

    const gate = deferred();
    spawnSubgraph.mockImplementationOnce(() => gate.promise);
    const first = undo(); // turns `a` back on; its respawn is held open
    const second = undo(); // key-repeat, while the first is still in flight

    expect(await second).toBe(false);
    expect(past()).toHaveLength(1);
    expect(future()).toHaveLength(1);

    gate.resolve();
    expect(await first).toBe(true);
    await settle();
    expect(past()).toHaveLength(1);
    expect(future()).toHaveLength(1);
    expect(enabled("a")).toBe(true);

    expect(await undo()).toBe(true);
    expect(ids()).toEqual(["a"]);
  });

  it("Cmd+Z during an in-flight timeline visit undoes the user's edit; neither the visit nor the replay is recorded", async () => {
    await seed([remote("a", { enabled: true }), remote("b", { enabled: false })], { a: cached(), b: cached(false) });
    await oneEnter("Q7186", "Marie Curie");
    await settle();
    const [, , lookupId] = ids();

    const gate = deferred();
    spawnSubgraph.mockImplementationOnce(() => gate.promise);
    const visit = goToBlock(timeline, 1); // shrinks `a`, then holds while respawning `b`
    await settle();

    expect(await undo()).toBe(true);
    gate.resolve();
    await visit;
    await settle();

    expect(ids()).toEqual(["a", "b"]);
    expect(enabled("a")).toBe(false);
    expect(enabled("b")).toBe(true);
    expect(past()).toEqual([]);
    expect(future()).toHaveLength(1);

    await redo();
    expect(ids()).toEqual(["a", "b", lookupId]);
    expect(enabled("a")).toBe(false);
  });

  it("the replay, including its async respawn tail, is never recorded as a new step", async () => {
    await seed([remote("a", { enabled: true })], { a: cached() });
    await setStructuralEnabled("a", false);
    await settle();

    await undo();
    await settle();
    expect(past()).toEqual([]);
    expect(future()).toHaveLength(1);

    await redo();
    await settle();
    expect(past()).toHaveLength(1);
    expect(future()).toEqual([]);
  });

  it("Cmd+Z while a lookup is still loading removes it now, and its result is cleaned up when it lands", async () => {
    const gate = deferred();
    runNamedQuery.mockImplementationOnce(async (query: NamedQuery) => {
      await gate.promise;
      return land(query);
    });
    const run = oneEnter("Q7186", "Marie Curie");
    await settle();
    const [id] = ids();

    expect(await undo()).toBe(true);
    expect(ids()).toEqual([]);
    despawnSubgraph.mockClear();

    gate.resolve();
    await run;
    await settle();

    expect(ids()).toEqual([]);
    expect(despawnSubgraph).toHaveBeenCalledWith("wikidata", id);
    expect(past()).toEqual([]);
    expect(future()).toHaveLength(1);
  });
});

describe("stacks and feedback", () => {
  it("a new action clears the redo stack", async () => {
    hideSelectedNodes(["a"]);
    await settle();
    await undo();
    expect(future()).toHaveLength(1);

    hideSelectedNodes(["b"]);
    await settle();
    expect(future()).toEqual([]);
  });

  it("keeps at most QUERY_HISTORY_LIMIT steps", async () => {
    for (let i = 0; i < QUERY_HISTORY_LIMIT + 5; i += 1) {
      hideSelectedNodes([`n${i}`]);
      await settle();
    }
    expect(past()).toHaveLength(QUERY_HISTORY_LIMIT);
  });

  it("says so when there is nothing to undo or redo", async () => {
    expect(await undo()).toBe(false);
    expect(lastToast()[0]).toBe("Nothing to undo");
    expect(await redo()).toBe(false);
    expect(lastToast()[0]).toBe("Nothing to redo");
  });

  it("the undo toast's Redo action redoes, and the redo toast's Undo action undoes", async () => {
    await oneEnter("Q7186", "Marie Curie");
    await settle();

    await undo();
    const [, undoOptions] = lastToast();
    expect(undoOptions?.action?.label).toBe("Redo");
    undoOptions!.action!.onClick();
    await settle();
    expect(ids()).toHaveLength(1);
    expect(lastToast()[0]).toBe("Redid: Marie Curie");

    const [, redoOptions] = lastToast();
    expect(redoOptions?.action?.label).toBe("Undo");
    redoOptions!.action!.onClick();
    await settle();
    expect(ids()).toEqual([]);
  });
});
