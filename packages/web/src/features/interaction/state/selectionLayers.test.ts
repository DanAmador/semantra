import { beforeEach, describe, expect, it } from "vitest";

import { getSelectedEdgeKeys, getSelectedNodeIds } from "./selectedIds";
import { clearSelection, selectEdge, selectNode } from "./selectionActions";
import {
  SELECTION_SINGLETON_ID,
  createNamedSelectionLayer,
  ensureSelectionSingleton,
  removeSelectionLayer,
  renameSelectionLayer,
} from "./selectionLayerCommands";
import { useSelectionStore } from "./selectionStore";

import { upsertQueryAction } from "@/entities/query/command/actionBindingCommands";
import { selectActionBindings } from "@/entities/query/model/actionBindingSelectors";
import { byId } from "@/entities/query/model/derivedQuery";
import { selectActiveQueryId } from "@/entities/query/model/queryProjection";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { SelectionClearHandler } from "@/features/interaction/handlers/SelectionClearHandler";
import type { AllIntents } from "@/features/interaction/intents";

const clearIntent = (selectionTarget?: "all" | "nodes" | "edges"): AllIntents => ({
  type: "clear",
  target: { type: "canvas", id: null },
  source: "keyboard",
  selectionTarget,
  pointer: { id: 1, source: "mouse" },
  timestamp: Date.now(),
  modifiers: { shift: false, ctrl: false, alt: false, meta: false },
});

const actionBindings = () =>
  selectActionBindings(useNamedQueryStore.getState().queries);

const activeLayer = () => {
  const id = selectActiveQueryId(useNamedQueryStore.getState().queries);
  if (!id) return undefined;
  const binding = actionBindings().find((b) => b.queryId === id);
  const query = useNamedQueryStore.getState().queries.find((q) => q.id === id);
  if (!binding || !query) return undefined;
  return {
    ...query,
    action: binding.action,
    enabled: binding.enabled,
    origin: binding.origin,
  };
};

const selectionQueries = () =>
  useNamedQueryStore.getState().queries.filter((q) => q.id.startsWith("selection:"));

const resetSelection = () =>
  useSelectionStore.setState({
    nodes: new Set<string>(),
    edges: new Set<string>(),
    inspectedNodeId: null,
    dragNodes: new Set<string>(),
  });

describe("selection (ephemeral) + label layers", () => {
  beforeEach(() => {
    useNamedQueryStore.getState().clear();
    useNamedQueryStore.getState().setActiveQuery(null);
    resetSelection();
  });

  // §D20: click-driven selection now backs onto a single, ever-present
  // singleton query instead of minting a fresh `selection:*` query per click.
  describe("ensureSelectionSingleton (spawn-once)", () => {
    it("creates the singleton on first call with fixed id/handle/label", () => {
      const id = ensureSelectionSingleton();
      expect(id).toBe(SELECTION_SINGLETON_ID);

      const query = useNamedQueryStore.getState().queries.find((q) => q.id === id);
      expect(query).toMatchObject({
        id: SELECTION_SINGLETON_ID,
        handle: "selection",
        label: "Selection",
        origin: "user",
        producer: {
          kind: "pipeline",
          source: { kind: "byId", ids: [] },
        },
      });

      const binding = actionBindings().find((b) => b.queryId === id);
      expect(binding).toMatchObject({ action: "label", enabled: true, origin: "user" });
    });

    it("is idempotent: calling it repeatedly never duplicates the query", () => {
      ensureSelectionSingleton();
      ensureSelectionSingleton();
      ensureSelectionSingleton();

      expect(selectionQueries()).toHaveLength(1);
      expect(actionBindings().filter((b) => b.queryId === SELECTION_SINGLETON_ID)).toHaveLength(1);
    });

    it("sets it as the active layer each time it is called", () => {
      ensureSelectionSingleton();
      useNamedQueryStore.getState().setActiveQuery(null);
      ensureSelectionSingleton();
      expect(selectActiveQueryId(useNamedQueryStore.getState().queries)).toBe(SELECTION_SINGLETON_ID);
    });

    it("preserves existing ids when re-ensured (does not reset on repeat calls)", () => {
      const id = ensureSelectionSingleton();
      const namedStore = useNamedQueryStore.getState();
      const query = namedStore.queries.find((q) => q.id === id)!;
      if (query.producer.kind === "pipeline") {
        namedStore.upsert({
          ...query,
          producer: {
            ...query.producer,
            source: byId(["n1", "n2"]),
          },
        });
      }

      ensureSelectionSingleton();

      const updated = useNamedQueryStore.getState().queries.find((q) => q.id === id);
      expect(updated?.producer).toMatchObject({ source: { kind: "byId", ids: ["n1", "n2"] } });
    });
  });

  describe("SelectionClearHandler + selection singleton", () => {
    const makeHandler = () =>
      new SelectionClearHandler(() => ({
        clearSelection: (target: "nodes" | "edges" | "all" = "all") => clearSelection(target),
        clearHovered: () => {},
      }));

    it("clearing on a virgin scene stays a no-op: does not create the singleton", () => {
      const handler = makeHandler();
      handler.handle(clearIntent());

      expect(selectionQueries()).toHaveLength(0);
    });

    it("clearing 'nodes' empties the singleton's ids without deleting the query", () => {
      ensureSelectionSingleton();
      const namedStore = useNamedQueryStore.getState();
      const query = namedStore.queries.find((q) => q.id === SELECTION_SINGLETON_ID)!;
      if (query.producer.kind === "pipeline") {
        namedStore.upsert({
          ...query,
          producer: { ...query.producer, source: byId(["n1", "n2"]) },
        });
      }

      const handler = makeHandler();
      handler.handle(clearIntent("nodes"));

      const after = useNamedQueryStore.getState().queries.find((q) => q.id === SELECTION_SINGLETON_ID);
      expect(after).toBeDefined();
      expect(after?.producer).toMatchObject({ source: { kind: "byId", ids: [] } });
      expect(selectionQueries()).toHaveLength(1);
    });

    it("clearing 'edges' does not touch the singleton's ids", () => {
      ensureSelectionSingleton();
      const namedStore = useNamedQueryStore.getState();
      const query = namedStore.queries.find((q) => q.id === SELECTION_SINGLETON_ID)!;
      if (query.producer.kind === "pipeline") {
        namedStore.upsert({
          ...query,
          producer: { ...query.producer, source: byId(["n1"]) },
        });
      }

      const handler = makeHandler();
      handler.handle(clearIntent("edges"));

      const after = useNamedQueryStore.getState().queries.find((q) => q.id === SELECTION_SINGLETON_ID);
      expect(after?.producer).toMatchObject({ source: { kind: "byId", ids: ["n1"] } });
    });

    it("does not change enabled state of the query's label action binding", () => {
      ensureSelectionSingleton();
      const handler = makeHandler();
      handler.handle(clearIntent("nodes"));

      const binding = actionBindings().find((b) => b.queryId === SELECTION_SINGLETON_ID);
      expect(binding?.enabled).toBe(true);
    });

    it("interleaved ensure + clear never yields more than one selection:* query", () => {
      ensureSelectionSingleton();
      const handler = makeHandler();

      handler.handle(clearIntent("nodes"));
      ensureSelectionSingleton();
      handler.handle(clearIntent("all"));
      ensureSelectionSingleton();

      expect(selectionQueries()).toHaveLength(1);
    });
  });

  describe("createNamedSelectionLayer (explicit promote-selection path)", () => {
    it("upserts a distinctly-handled label layer and makes it active", () => {
      const id = createNamedSelectionLayer("Layer A");
      expect(id).not.toBe(SELECTION_SINGLETON_ID);
      expect(selectActiveQueryId(useNamedQueryStore.getState().queries)).toBe(id);
      const layer = activeLayer();
      expect(layer).toMatchObject({
        id,
        action: "label",
        label: "Layer A",
        origin: "user",
        producer: {
          kind: "pipeline",
          source: { kind: "byId", ids: [] },
        },
      });
    });

    it("sets origin to user on both action and named query", () => {
      const id = createNamedSelectionLayer("Layer A");
      const binding = actionBindings().find((b) => b.queryId === id);
      const query = useNamedQueryStore.getState().queries.find((q) => q.id === id);
      expect(binding?.origin).toBe("user");
      expect(query?.origin).toBe("user");
    });

    it("renameLayer patches the label in place", () => {
      const id = createNamedSelectionLayer();
      renameSelectionLayer(id, "Renamed");
      expect(activeLayer()?.label).toBe("Renamed");
    });

    it("promoted label layer flips origin to user on both action and named query", () => {
      const id = createNamedSelectionLayer("Layer A");

      const binding = actionBindings().find((b) => b.queryId === id);
      const named = useNamedQueryStore.getState();
      const query = named.queries.find((q) => q.id === id);

      expect(binding).toBeDefined();
      expect(query).toBeDefined();

      if (query && binding) {
        named.upsert({ ...query, handle: "promoted-handle", origin: "user" });
        upsertQueryAction({ ...binding, origin: "user" });
      }

      const updatedBinding = actionBindings().find((b) => b.queryId === id);
      const updatedQuery = useNamedQueryStore.getState().queries.find((q) => q.id === id);
      expect(updatedBinding?.origin).toBe("user");
      expect(updatedQuery?.origin).toBe("user");
    });

    it("removeLayer drops the query and clears the active id", () => {
      const id = createNamedSelectionLayer();
      removeSelectionLayer(id);
      expect(selectActiveQueryId(useNamedQueryStore.getState().queries)).toBeNull();
      expect(actionBindings()).toHaveLength(0);
    });
  });

  // §G2 single-write (S1, supersedes part of SEL-2's runtime wiring): selectNode
  // atomically writes the transient selectionStore AND stamps the durable
  // selection singleton's byId ids; no caller can diverge the two.
  describe("selectionActions (single-write)", () => {
    it("selectNode writes the ephemeral store and stamps the singleton atomically", () => {
      selectNode("n1");
      expect(getSelectedNodeIds()).toEqual(new Set(["n1"]));
      expect(selectActiveQueryId(useNamedQueryStore.getState().queries)).toBe(SELECTION_SINGLETON_ID);
      const singleton = useNamedQueryStore
        .getState()
        .queries.find((q) => q.id === SELECTION_SINGLETON_ID);
      expect(singleton?.producer).toMatchObject({
        source: { kind: "byId", ids: ["n1"] },
      });
    });

    it("path-gesture-style adds keep singleton ids mirroring the store (G2)", () => {
      selectNode("n1", "replace");
      selectNode("n2", "add"); // PathGestureHandler:85 uses exactly this call
      const singleton = useNamedQueryStore
        .getState()
        .queries.find((q) => q.id === SELECTION_SINGLETON_ID);
      const singletonIds =
        singleton?.producer.kind === "pipeline" && singleton.producer.source.kind === "byId"
          ? new Set(singleton.producer.source.ids)
          : new Set<string>();
      expect(singletonIds).toEqual(getSelectedNodeIds());
    });

    it("clearSelection('nodes'|'all') empties the singleton ids too", () => {
      selectNode("n1", "replace");
      clearSelection("all");
      const singleton = useNamedQueryStore
        .getState()
        .queries.find((q) => q.id === SELECTION_SINGLETON_ID);
      expect(singleton?.producer).toMatchObject({
        source: { kind: "byId", ids: [] },
      });
    });

    it("add / remove / replace mutate the active node set", () => {
      selectNode("n1", "replace");
      selectNode("n2", "add");
      expect(getSelectedNodeIds()).toEqual(new Set(["n1", "n2"]));

      selectNode("n1", "remove");
      expect(getSelectedNodeIds()).toEqual(new Set(["n2"]));

      selectNode("n3", "replace");
      expect(getSelectedNodeIds()).toEqual(new Set(["n3"]));
    });

    it("selectEdge replace keeps the node selection intact", () => {
      selectNode("n1", "replace");
      selectEdge("e1", "replace");
      expect(getSelectedNodeIds()).toEqual(new Set(["n1"]));
      expect(getSelectedEdgeKeys()).toEqual(new Set(["e1"]));
    });

    it("clearSelection empties the active set", () => {
      selectNode("n1", "replace");
      selectEdge("e1", "add");
      clearSelection();
      expect(getSelectedNodeIds()).toEqual(new Set());
      expect(getSelectedEdgeKeys()).toEqual(new Set());
    });

    it("clearSelection('edges') keeps nodes", () => {
      selectNode("n1", "replace");
      selectEdge("e1", "add");
      clearSelection("edges");
      expect(getSelectedNodeIds()).toEqual(new Set(["n1"]));
      expect(getSelectedEdgeKeys()).toEqual(new Set());
    });
  });

  describe("same-tick write", () => {
    it("a selectNode write is visible to selectionStore subscribers in the same tick", () => {
      let observed: number | null = null;
      const unsub = useSelectionStore.subscribe((state) => {
        observed = state.nodes.size;
      });
      selectNode("n1", "replace");
      unsub();
      expect(observed).toBe(1);
      expect(getSelectedNodeIds()).toEqual(new Set(["n1"]));
    });
  });
});
