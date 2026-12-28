import { beforeEach, describe, expect, it, vi } from "vitest";

const loadControls = vi.hoisted(() => ({
  loadAllIntoScene: vi.fn(),
  loadableSceneSources: vi.fn(),
  unavailableLoadableSceneSources: vi.fn(),
}));

const toastMock = vi.hoisted(() => ({
  loading: vi.fn(() => "toast-id"),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}));

const runNamedQueryMock = vi.hoisted(() => vi.fn());
const sceneDataSourceStoreMock = vi.hoisted(() => ({
  attachSource: vi.fn(),
  detachSource: vi.fn(),
}));

const fakeSource = vi.hoisted(() => ({
  sourceId: "src-1",
  sourceName: "Wikidata",
  connectorId: "wikidata" as const,
}));

vi.mock("@/features/scene/query-explorer/loadAllControls", () => loadControls);
const askMock = vi.hoisted(() => vi.fn(() => Promise.resolve(true)));
vi.mock("@/shared/ui/askToConfirm", () => ({ askToConfirm: askMock }));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/entities/query/lib/runNamedQuery", () => ({
  runNamedQuery: (...args: unknown[]) => runNamedQueryMock(...args),
}));
vi.mock("@/entities/brain/store", () => ({
  useGraphStore: { getState: () => ({ brain: { graph: {} } }) },
}));
vi.mock("@/entities/source/sceneDataSourceStore", () => ({
  useSceneDataSourceStore: {
    getState: () => ({
      attachedSources: new Map([["src-1", fakeSource]]),
      attachSource: sceneDataSourceStoreMock.attachSource,
      detachSource: sceneDataSourceStoreMock.detachSource,
    }),
  },
}));

import { runQueryCommand } from "./runQueryCommand";

import {
  selectInactiveNodeKinds,
} from "@/entities/ontology/store/ontologyQueryStore";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { byId, byKind } from "@/entities/query/model/derivedQuery";
import type {
  QueryProposal,
  RemoteOperation,
  RemoteQueryPlan,
} from "@/entities/query/model/remoteQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { queryClient } from "@/shared/api/queryClient";
import { useSessionQueryActivityStore } from "@/shared/store/sessionQueryActivityStore";

/** A plan bound to the one attached source the scene-store mock exposes. */
const planFor = (operation: RemoteOperation): RemoteQueryPlan => ({
  kind: "remote",
  connectorId: "wikidata",
  sourceId: "src-1",
  sourceName: "Wikidata",
  operation,
});

/**
 * A fully-resolved proposal — the whole instruction the handler executes. The
 * former `connectorSeed`/`connectorExpand` split is now one `lookup` operation
 * distinguished by `depth` (0 = seed, 1/2 = expand).
 */
const lookupProposal = (depth: 0 | 1 | 2 = 0): QueryProposal => ({
  canonicalText: depth ? `find Bread depth ${depth}` : "find Bread",
  plan: planFor({
    kind: "lookup",
    entity: { id: "Q1", label: "Bread" },
    depth,
    direction: "both",
    limit: 80,
  }),
  explanation: `Bring Bread into the Scene from Wikidata.`,
  unresolved: [],
  warnings: [],
});

const remoteProducer = (operation: RemoteOperation) =>
  ({ kind: "remote", plan: planFor(operation) }) as const;

const lookupOf = (id: string, sourceId = "src-1"): RemoteQueryPlan => ({
  ...planFor({
    kind: "lookup",
    entity: { id, label: id },
    depth: 0,
    direction: "both",
    limit: 80,
  }),
  sourceId,
});

const actionBindings = () =>
  selectActionBindings(useNamedQueryStore.getState().queries);

const isNodeKindActive = (kind: string) =>
  !selectInactiveNodeKinds(useNamedQueryStore.getState().queries).has(kind);

describe("runQueryCommand", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    loadControls.loadAllIntoScene.mockReset();
    loadControls.loadableSceneSources.mockReset();
    loadControls.unavailableLoadableSceneSources.mockReset().mockReturnValue([]);
    runNamedQueryMock.mockReset().mockResolvedValue({ resultId: "r", count: 1 });
    toastMock.loading.mockClear();
    toastMock.success.mockClear();
    toastMock.warning.mockClear();
    toastMock.error.mockClear();
    toastMock.loading.mockReturnValue("toast-id");
    sceneDataSourceStoreMock.attachSource.mockReset();
    sceneDataSourceStoreMock.detachSource.mockReset();
    useSessionQueryActivityStore.setState({ hasRunQuery: false });
  });

  // PG1: the quick-start rail's session-scoped gate reads this flag; it must flip
  // the moment ANY query runs through the single dispatcher, regardless of family.
  describe("session query activity gate (PG1)", () => {
    it("flips hasRunQuery from false to true on the first call, of any family", () => {
      expect(useSessionQueryActivityStore.getState().hasRunQuery).toBe(false);

      runQueryCommand({ family: "traversal", kind: "hideKind", nodeKind: "Person" });

      expect(useSessionQueryActivityStore.getState().hasRunQuery).toBe(true);
    });

    it("stays true after subsequent calls (idempotent, never resets)", () => {
      runQueryCommand({ family: "traversal", kind: "hideKind", nodeKind: "Person" });
      runQueryCommand({ family: "traversal", kind: "showKind", nodeKind: "Person" });

      expect(useSessionQueryActivityStore.getState().hasRunQuery).toBe(true);
    });
  });

  describe("traversal family", () => {
    it("hideKind / showKind route through the ontology store", () => {
      runQueryCommand({ family: "traversal", kind: "hideKind", nodeKind: "Person" });
      expect(isNodeKindActive("Person")).toBe(false);

      runQueryCommand({ family: "traversal", kind: "showKind", nodeKind: "Person" });
      expect(isNodeKindActive("Person")).toBe(true);
    });

    it("a lens (applyEffect) does not mint with labels: its action is what it shows", async () => {
      await runQueryCommand({
        family: "traversal",
        kind: "applyEffect",
        source: byKind("Person"),
        effectors: [],
        action: "highlight",
        id: "lens-1",
      });
      const lens = useNamedQueryStore.getState().queries.find((q) => q.id === "lens-1");
      expect(lens).toBeDefined();
      expect(lens?.labelsEnabled).toBeUndefined();
    });

    it("applyEffect upserts a new traversal query", () => {
      runQueryCommand({
        family: "traversal",
        kind: "applyEffect",
        source: byKind("Person"),
        effectors: [],
        action: "dim",
        id: "q1",
      });
      const [b] = actionBindings();
      const q = useNamedQueryStore.getState().queries.find((query) => query.id === "q1");
      expect(b).toMatchObject({
        queryId: "q1",
        action: "dim",
      });
      expect(q?.producer).toMatchObject({
        kind: "pipeline",
        source: { kind: "byKind", nodeKind: "Person" },
      });
    });

    it("setAction / setPriority / rename patch an existing query in place", () => {
      runQueryCommand({
        family: "traversal",
        kind: "applyEffect",
        source: byId(["p1"]),
        effectors: [],
        action: "label",
        id: "q1",
      });

      runQueryCommand({ family: "traversal", kind: "setAction", id: "q1", action: "highlight" });
      runQueryCommand({ family: "traversal", kind: "rename", id: "q1", label: "My layer" });

      const [b] = actionBindings();
      const q = useNamedQueryStore.getState().queries.find((query) => query.id === "q1");
      expect(b).toMatchObject({
        queryId: "q1",
        action: "highlight",
      });
      expect(q?.label).toBe("My layer");
    });

    it("setAction on a missing id is a no-op", () => {
      runQueryCommand({ family: "traversal", kind: "setAction", id: "ghost", action: "hide" });
      expect(actionBindings()).toHaveLength(0);
    });

    it("setEnabled / remove operate on the query store", () => {
      runQueryCommand({
        family: "traversal",
        kind: "applyEffect",
        source: byId(["p1"]),
        effectors: [],
        action: "label",
        id: "q1",
      });

      runQueryCommand({ family: "traversal", kind: "setEnabled", id: "q1", enabled: false });
      expect(actionBindings()[0]?.enabled).toBe(false);

      runQueryCommand({ family: "traversal", kind: "remove", id: "q1" });
      expect(actionBindings()).toHaveLength(0);
    });
  });

  describe("remote family", () => {
    it("mints a durable remote producer carrying the proposal's plan verbatim", async () => {
      const proposal = lookupProposal(1);

      await runQueryCommand({ family: "remote", proposal });

      const queries = useNamedQueryStore.getState().queries;
      expect(queries).toHaveLength(1);
      expect(queries[0]).toMatchObject({
        label: proposal.explanation,
        enabled: true,
        producer: { kind: "remote", plan: proposal.plan },
      });
      expect(runNamedQueryMock).toHaveBeenCalledTimes(1);
    });

    it("re-runs a repeated lookup in place, re-enabling it rather than minting a duplicate", async () => {
      await runQueryCommand({ family: "remote", proposal: lookupProposal(0) });
      const minted = useNamedQueryStore.getState().queries[0]!;
      useNamedQueryStore.getState().upsert({ ...minted, enabled: false });

      await runQueryCommand({ family: "remote", proposal: lookupProposal(0) });

      const queries = useNamedQueryStore.getState().queries;
      expect(queries).toHaveLength(1);
      expect(queries[0]).toMatchObject({
        id: minted.id,
        handle: minted.handle,
        enabled: true,
      });
      expect(runNamedQueryMock).toHaveBeenCalledTimes(2);
    });

    // #58: what a user query brings in is named, through the per-query flag the T toggle
    // flips (a label BINDING on that query), never a system label authority.
    it("mints the user's fetch with labels on", async () => {
      await runQueryCommand({ family: "remote", proposal: lookupProposal(1) });

      const [minted] = useNamedQueryStore.getState().queries;
      expect(minted).toMatchObject({ origin: "user", labelsEnabled: true });
      expect(actionBindings()).toContainEqual(
        expect.objectContaining({ queryId: minted!.id, action: "label", origin: "user" })
      );
    });

    it("a re-run keeps the user's label choice instead of resetting it", async () => {
      await runQueryCommand({ family: "remote", proposal: lookupProposal(0) });
      const minted = useNamedQueryStore.getState().queries[0]!;
      // The user pressed T (labels off) before running the same query again.
      useNamedQueryStore.getState().upsert({ ...minted, labelsEnabled: false });

      await runQueryCommand({ family: "remote", proposal: lookupProposal(0) });

      expect(useNamedQueryStore.getState().queries[0]?.labelsEnabled).toBe(false);
    });

    it("keeps a depth-1 lookup distinct from a depth-0 lookup of the same entity", async () => {
      await runQueryCommand({ family: "remote", proposal: lookupProposal(0) });
      await runQueryCommand({ family: "remote", proposal: lookupProposal(1) });

      expect(useNamedQueryStore.getState().queries).toHaveLength(2);
    });

    it("refuses to run a proposal with unresolved terms", async () => {
      const proposal: QueryProposal = {
        ...lookupProposal(0),
        unresolved: [{ role: "entity", text: "Bread" }],
      };

      await expect(runQueryCommand({ family: "remote", proposal })).rejects.toThrow(
        /unresolved/i
      );
      expect(runNamedQueryMock).not.toHaveBeenCalled();
      expect(useNamedQueryStore.getState().queries).toHaveLength(0);
    });

    // DX23: a "Run again" must evict the cached result under the plan's own key,
    // or the rerun silently re-serves the stale payload instead of re-fetching.
    const remoteCacheKey = (plan: RemoteQueryPlan) =>
      ["remote-query", plan.connectorId, plan.sourceId, plan.operation] as const;

    it("a rerun evicts the cached remote result so the run is not short-circuited", async () => {
      const proposal = lookupProposal(1);
      const key = remoteCacheKey(proposal.plan);
      queryClient.setQueryData(key, { descriptor: {}, payload: { nodes: [], links: [] } });
      expect(queryClient.getQueryData(key)).toBeDefined();

      await runQueryCommand({ family: "remote", proposal, rerun: true });

      expect(queryClient.getQueryData(key)).toBeUndefined();
    });

    it("a plain (non-rerun) remote command leaves the warm cache in place", async () => {
      const proposal = lookupProposal(2);
      const key = remoteCacheKey(proposal.plan);
      queryClient.setQueryData(key, { descriptor: {}, payload: { nodes: [], links: [] } });

      await runQueryCommand({ family: "remote", proposal });

      expect(queryClient.getQueryData(key)).toBeDefined();
    });
  });

  describe("structural family", () => {
    it("loads a single source through the shared load helper", async () => {
      loadControls.loadAllIntoScene.mockResolvedValue(undefined);

      await runQueryCommand({
        family: "structural",
        kind: "load",
        target: {
          scope: "source",
          sourceId: "proj-1",
          sourceName: "Project One",
        },
      });

      expect(loadControls.loadAllIntoScene).toHaveBeenCalledWith(
        "proj-1",
        "Project One"
      );
    });

    it("fans out all-source loads over loadable sources only", async () => {
      vi.stubGlobal("window", {});
      loadControls.loadableSceneSources.mockReturnValue([
        { sourceId: "proj-1", sourceName: "Project One" },
        { sourceId: "proj-2", sourceName: "Project Two" },
      ]);
      loadControls.loadAllIntoScene.mockResolvedValue(undefined);

      await runQueryCommand({
        family: "structural",
        kind: "load",
        target: { scope: "all" },
      });

      expect(askMock).toHaveBeenCalledWith(expect.objectContaining({ title: "Load 2 sources into the Scene?" }));
      expect(loadControls.loadAllIntoScene).toHaveBeenCalledTimes(2);
      expect(loadControls.loadAllIntoScene).toHaveBeenNthCalledWith(
        1,
        "proj-1",
        "Project One",
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
      expect(loadControls.loadAllIntoScene).toHaveBeenNthCalledWith(
        2,
        "proj-2",
        "Project Two",
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });

    it("cancels an all-source load without scheduling remaining sources", async () => {
      vi.stubGlobal("window", {});
      loadControls.loadableSceneSources.mockReturnValue([
        { sourceId: "proj-1", sourceName: "Project One" },
        { sourceId: "proj-2", sourceName: "Project Two" },
      ]);
      loadControls.loadAllIntoScene.mockImplementation(
        (_sourceId: string, _sourceName: string, options?: { signal?: AbortSignal }) =>
          new Promise<void>((_resolve, reject) => {
            options?.signal?.addEventListener("abort", () => {
              const error = new Error("Request aborted");
              error.name = "AbortError";
              reject(error);
            });
          })
      );

      const run = runQueryCommand({
        family: "structural",
        kind: "load",
        target: { scope: "all" },
      });
      await vi.waitFor(() => expect(toastMock.loading).toHaveBeenCalled());

      const loadingOptions = (
        toastMock.loading.mock.calls as unknown as Array<
          [string, { action?: { onClick?: () => void } }]
        >
      )[0]?.[1];
      expect(loadingOptions?.action?.onClick).toBeTypeOf("function");
      loadingOptions!.action!.onClick!();
      await run;

      expect(loadControls.loadAllIntoScene).toHaveBeenCalledTimes(1);
      const options = loadControls.loadAllIntoScene.mock.calls[0]?.[2] as
        | { signal?: AbortSignal }
        | undefined;
      expect(options?.signal?.aborted).toBe(true);
    });

    // #111 fix round 1: a restore no longer detaches a source it couldn't recover, so a
    // user-dropped file that never comes back stays attached indefinitely. "Load all"
    // must skip it (not attempt a doomed load) and say so, without losing the sources
    // that ARE available.
    it("loads the available source and reports the one it skipped as unavailable", async () => {
      loadControls.loadableSceneSources.mockReturnValue([
        { sourceId: "proj-1", sourceName: "Project One" },
      ]);
      loadControls.unavailableLoadableSceneSources.mockReturnValue([
        { sourceId: "imported-gone-abc123", sourceName: "gone-graph" },
      ]);
      loadControls.loadAllIntoScene.mockResolvedValue(undefined);

      await runQueryCommand({ family: "structural", kind: "load", target: { scope: "all" } });

      expect(loadControls.loadAllIntoScene).toHaveBeenCalledTimes(1);
      expect(loadControls.loadAllIntoScene).toHaveBeenCalledWith(
        "proj-1",
        "Project One",
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
      expect(toastMock.warning).toHaveBeenCalledWith(
        expect.stringContaining('"gone-graph"')
      );
      expect(String(toastMock.warning.mock.calls[0]?.[0])).toContain("isn't loaded anymore");
    });

    it("a throwing source doesn't abort the loop: the other loadable sources still load", async () => {
      vi.stubGlobal("window", {});
      loadControls.loadableSceneSources.mockReturnValue([
        { sourceId: "proj-1", sourceName: "Project One" },
        { sourceId: "proj-2", sourceName: "Project Two" },
      ]);
      loadControls.loadAllIntoScene.mockImplementation(async (sourceId: string) => {
        if (sourceId === "proj-1") throw new Error("network down");
      });

      await runQueryCommand({ family: "structural", kind: "load", target: { scope: "all" } });

      expect(loadControls.loadAllIntoScene).toHaveBeenCalledTimes(2);
      expect(loadControls.loadAllIntoScene).toHaveBeenNthCalledWith(
        1,
        "proj-1",
        "Project One",
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
      expect(loadControls.loadAllIntoScene).toHaveBeenNthCalledWith(
        2,
        "proj-2",
        "Project Two",
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
      // One failure, one success: reported as a partial success, not a hard failure,
      // and the toast id from the loading state is reused (never a second, orphaned toast).
      expect(toastMock.success).not.toHaveBeenCalled();
      expect(toastMock.warning).toHaveBeenCalledWith(
        "Loaded 1/2 sources",
        expect.objectContaining({ id: "toast-id", description: expect.stringContaining("network down") })
      );
    });

    it("detaches a source and removes only its attach marker query", async () => {
      const namedStore = useNamedQueryStore.getState();
      namedStore.upsert({
        id: "attach:src-1",
        handle: "attach_src_1",
        label: "Attached: Wikidata",
        origin: "system",
        producer: { kind: "pipeline", source: byId([]), effectors: [] },
      });
      namedStore.upsert({
        id: "attach:other",
        handle: "attach_other",
        label: "Attached: Other",
        origin: "system",
        producer: { kind: "pipeline", source: byId([]), effectors: [] },
      });
      namedStore.upsert({
        id: "user-query",
        handle: "user_query",
        label: "User query",
        origin: "user",
        producer: { kind: "pipeline", source: byId(["n1"]), effectors: [] },
      });

      await runQueryCommand({
        family: "structural",
        kind: "detach",
        sourceId: "src-1",
      });

      expect(sceneDataSourceStoreMock.detachSource).toHaveBeenCalledWith("src-1");
      expect(useNamedQueryStore.getState().queries.map((query) => query.id).sort()).toEqual([
        "attach:other",
        "user-query",
      ]);
    });

    it("detach purges queries whose only claim on the source is a compound child's plan (the case the old store filter missed)", async () => {
      const namedStore = useNamedQueryStore.getState();
      namedStore.upsert({
        id: "attach:src-1",
        handle: "attach_src_1",
        label: "Attached: Wikidata",
        origin: "system",
        producer: { kind: "pipeline", source: byId([]), effectors: [] },
      });
      // A remote producer names its source in its plan, so the purge finds it
      // directly.
      namedStore.upsert({
        id: "remote-ref",
        handle: "remote_ref",
        label: "Lookup in src-1",
        origin: "user",
        producer: remoteProducer({
          kind: "lookup",
          entity: { id: "Q1", label: "Q1" },
          depth: 0,
          direction: "both",
          limit: 80,
        }),
      });
      // A compound producer naming no source itself — only its CHILD's plan binds
      // src-1. The old `sceneDataSourceStore.detachSource` filter (which read a
      // producer's own `sourceId`) would have missed this; the purge must recurse.
      namedStore.upsert({
        id: "compound-child-ref",
        handle: "compound_child_ref",
        label: "Compound whose child binds src-1",
        origin: "user",
        producer: {
          kind: "compound",
          op: "union",
          children: [
            {
              id: "compound-child-ref:child",
              handle: "compound_child_ref_child",
              label: "child",
              origin: "user",
              producer: { kind: "remote", plan: lookupOf("Q2") },
            },
          ],
        },
      });
      // Same connector, different source — must survive.
      namedStore.upsert({
        id: "unrelated-query",
        handle: "unrelated_query",
        label: "Unrelated",
        origin: "user",
        producer: { kind: "remote", plan: lookupOf("Q9", "src-2") },
      });

      await runQueryCommand({
        family: "structural",
        kind: "detach",
        sourceId: "src-1",
      });

      expect(useNamedQueryStore.getState().queries.map((query) => query.id).sort()).toEqual([
        "unrelated-query",
      ]);
    });
  });
});
