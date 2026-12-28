/**
 * Determinism harness: drives the real stores, brain, and derivation/label
 * reconcilers via `renderHook` so property suites exercise real mount-time
 * seams, not just pure helpers. Ops are pure data resolved against live state.
 */
import { act, renderHook, type RenderHookResult } from "@testing-library/react";


import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import { useGraphStore } from "@/entities/brain/store/graphStore";
import { useHoverStore } from "@/entities/brain/store/hoverStore";
import { useOntologyPreviewStore } from "@/entities/ontology/store/ontologyPreviewStore";
import { byId } from "@/entities/query/model/derivedQuery";
import type { NamedQuery } from "@/entities/query/model/namedQuery";
import { selectActiveQueryId } from "@/entities/query/model/queryProjection";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import {
  clearSelection,
  selectNode,
} from "@/features/interaction/state/selectionActions";
import { SELECTION_SINGLETON_ID } from "@/features/interaction/state/selectionLayerCommands";
import { useSelectionStore } from "@/features/interaction/state/selectionStore";
import { clearPipelineCache } from "@/features/scene/derivation/pipelineResolvers";
import { useDerivationSync } from "@/features/scene/derivation/useDerivationSync";
import { AttributeAccumulator } from "@/features/scene/graph/view/Graph/Coordinator/AttributeAccumulator";
import { useLabelVisualSync } from "@/features/scene/graph/view/Graph/Coordinator/useLabelVisualSync";
import {
  applyProjectionSource,
  clearAllProjectionSources,
  clearProjectionSource,
} from "@/features/scene/query-explorer/useProjectionQuerySync";
import { setTimeout } from "@/shared/lib/timers";
import { useLabelStore } from "@/shared/store/labelStore";

// Seeded PRNG (inline mulberry32; no new dependency).
export const mulberry32 = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** The node id namespace ops draw from (budget: ≤ 30 nodes). */
const NODE_POOL_SIZE = 12;
const nodeId = (i: number) => `n${i}`;
const edgeKey = (s: string, t: string) => `e:${s}->${t}`;

export const brain = (): GraphologyBrain => useGraphStore.getState().brain;

// Op vocabulary.
export type SelectionMode = "add" | "replace" | "remove";

export type Op =
  | { k: "addNode"; id: string }
  | { k: "dropNode"; id: string }
  | { k: "addEdge"; id: string; s: string; t: string }
  | { k: "dropEdge"; id: string }
  | { k: "hover"; id: string }
  | { k: "hoverEnd" }
  | { k: "select"; id: string; mode: SelectionMode }
  | { k: "clear" }
  | { k: "inspect"; id: string | null }
  | { k: "setPreview"; ids: string[] }
  | { k: "clearPreview" }
  | { k: "toggleLabel"; id: string }
  | { k: "toggleQueryEnabled" }
  | { k: "pathStart"; id: string }
  | { k: "pathCommit"; id: string }
  | { k: "pathCancel" }
  | { k: "projectionOn"; ids: string[] }
  | { k: "projectionOff" };

const NODE_ATTRS_NEW = { active: true } as unknown as BrainNodeAttributes;
const EDGE_ATTRS_NEW = {} as unknown as BrainLinkAttributes;

const existingNodeIds = (): string[] => {
  const ids: string[] = [];
  brain().graph.forEachNode((id) => ids.push(id));
  return ids;
};
const existingEdgeKeys = (): string[] => {
  const keys: string[] = [];
  brain().graph.forEachEdge((k) => keys.push(k));
  return keys;
};

/**
 * A plain node click, exactly `SelectionHandler.handle`'s command call: the
 * single `selectNode` command atomically writes the ephemeral `selectionStore`
 * and stamps the durable selection query.
 */
const clickSelect = (id: string, mode: SelectionMode): void => {
  selectNode(id, mode);
};

const labelQueryId = (id: string) => `label:node:${id}`;

/** Toggle a persisted `label`-action NamedQuery for one node. */
const toggleNodeLabel = (id: string): void => {
  const namedStore = useNamedQueryStore.getState();
  const existing = namedStore.queries.find((q) => q.id === labelQueryId(id));
  if (existing) {
    namedStore.removeByHandle(existing.handle);
    return;
  }
  namedStore.upsert({
    id: labelQueryId(id),
    handle: `lbl_${id}`,
    label: `Label ${id}`,
    producer: { kind: "pipeline", source: byId([id]), effectors: [] },
    action: "label",
    origin: "user",
  });
};

const applyOp = (op: Op): void => {
  const b = brain();
  switch (op.k) {
    case "addNode":
      if (!b.graph.hasNode(op.id)) {
        b.mutate.addNode(op.id, { ...NODE_ATTRS_NEW, label: op.id } as BrainNodeAttributes);
      }
      return;
    case "dropNode":
      if (b.graph.hasNode(op.id)) b.mutate.dropNode(op.id);
      return;
    case "addEdge":
      if (
        b.graph.hasNode(op.s) &&
        b.graph.hasNode(op.t) &&
        op.s !== op.t &&
        !b.graph.hasEdge(op.id)
      ) {
        b.mutate.addEdge(op.id, op.s, op.t, EDGE_ATTRS_NEW);
      }
      return;
    case "dropEdge":
      if (b.graph.hasEdge(op.id)) b.mutate.dropEdge(op.id);
      return;
    case "hover":
      useHoverStore.getState().setHoveredNode(op.id);
      return;
    case "hoverEnd":
      useHoverStore.getState().clearHovered();
      return;
    case "select":
      clickSelect(op.id, op.mode);
      return;
    case "clear":
      clearSelection("all");
      return;
    case "inspect":
      useSelectionStore.getState().setInspectedNodeId(op.id);
      return;
    case "setPreview":
      useOntologyPreviewStore.getState().setPreview(op.ids, []);
      return;
    case "clearPreview":
      useOntologyPreviewStore.getState().clearPreview();
      return;
    case "toggleLabel":
      toggleNodeLabel(op.id);
      return;
    case "toggleQueryEnabled": {
      // Toggle the enabled flag of some existing user label query (real command).
      const q = useNamedQueryStore
        .getState()
        .queries.find((x) => x.action === "label" && x.id !== SELECTION_SINGLETON_ID);
      if (q) useNamedQueryStore.getState().setEnabled(q.id, q.enabled === false);
      return;
    }
    case "pathStart":
      useInteractivePathStore.getState().activate(op.id);
      return;
    case "pathCommit":
      // Mirrors PathGestureHandler.ts — `selectNode` also stamps the singleton.
      selectNode(op.id, "add");
      useInteractivePathStore.getState().deactivate();
      return;
    case "pathCancel":
      useInteractivePathStore.getState().deactivate();
      return;
    case "projectionOn":
      // Through the real command: upserts the transient system:projection query
      // evaluated in the main pass; the focus store is only a read-model.
      applyProjectionSource({
        focusKey: "harness",
        enabled: true,
        hops: 1,
        mode: "dim",
        nodeIds: op.ids.filter((id) => b.graph.hasNode(id)),
      });
      return;
    case "projectionOff":
      clearProjectionSource("harness");
      return;
  }
};

const applyOps = (ops: Op[]): void => {
  for (const op of ops) applyOp(op);
};

// Op generation.
const pickNode = (rng: () => number) => nodeId(Math.floor(rng() * NODE_POOL_SIZE));
const pickMode = (rng: () => number): SelectionMode => {
  const r = rng();
  return r < 0.6 ? "replace" : r < 0.85 ? "add" : "remove";
};

/**
 * Weighted op stream. Front-loads `addNode` so the graph is non-empty before the
 * interaction ops matter, then draws the full vocabulary. Deterministic in `rng`.
 */
export const generateOps = (rng: () => number, count: number): Op[] => {
  const ops: Op[] = [];
  // Seed a few nodes first so early interactions have targets.
  const seedNodes = Math.min(4, Math.max(2, Math.floor(rng() * 4) + 2));
  for (let i = 0; i < seedNodes; i += 1) ops.push({ k: "addNode", id: pickNode(rng) });

  for (let i = ops.length; i < count; i += 1) {
    const r = rng();
    const a = pickNode(rng);
    const bId = pickNode(rng);
    if (r < 0.14) ops.push({ k: "addNode", id: a });
    else if (r < 0.2) ops.push({ k: "dropNode", id: a });
    else if (r < 0.3) ops.push({ k: "addEdge", id: edgeKey(a, bId), s: a, t: bId });
    else if (r < 0.34) ops.push({ k: "dropEdge", id: edgeKey(a, bId) });
    else if (r < 0.48) ops.push({ k: "hover", id: a });
    else if (r < 0.53) ops.push({ k: "hoverEnd" });
    else if (r < 0.65) ops.push({ k: "select", id: a, mode: pickMode(rng) });
    else if (r < 0.69) ops.push({ k: "clear" });
    else if (r < 0.74) ops.push({ k: "inspect", id: rng() < 0.8 ? a : null });
    else if (r < 0.79) ops.push({ k: "setPreview", ids: [a, bId] });
    else if (r < 0.82) ops.push({ k: "clearPreview" });
    else if (r < 0.9) ops.push({ k: "toggleLabel", id: a });
    else if (r < 0.93) ops.push({ k: "toggleQueryEnabled" });
    else if (r < 0.95) ops.push({ k: "pathStart", id: a });
    else if (r < 0.97) ops.push({ k: "pathCommit", id: a });
    else if (r < 0.985) ops.push({ k: "projectionOn", ids: [a, bId] });
    else ops.push({ k: "projectionOff" });
  }
  return ops;
};

export const shuffle = <T>(items: T[], rng: () => number): T[] => {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};

// Harness mount + flush.
type Harness = RenderHookResult<unknown, unknown>;
let harness: Harness | null = null;

/**
 * Mount the two painter-input authorities against the singleton brain.
 * Removes `requestAnimationFrame` so {@link flush} drains via `setTimeout(0)`
 * instead of jsdom's ~16ms rAF timer, keeping the seed budget fast.
 */
export const mountHarness = (): void => {
  if (harness) return;
  delete (window as { requestAnimationFrame?: unknown }).requestAnimationFrame;
  delete (window as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
  const accumulatorRef = { current: new AttributeAccumulator() };
  harness = renderHook(() => {
    useDerivationSync();
    useLabelVisualSync({ accumulatorRef, brain: brain() });
  });
};

export const unmountHarness = (): void => {
  harness?.unmount();
  harness = null;
};

/**
 * Drain the derivation frame-coalescer and label reconciler microtask. Four
 * rounds of macrotask+microtask settling cover the topology→recompute→
 * label-source→reconcile cascade.
 */
export const flush = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 4; i += 1) {
      await new Promise<void>((r) => setTimeout(r, 0));
      await Promise.resolve();
      await Promise.resolve();
    }
  });
};

/** Apply an op sequence inside an act() boundary, then settle. */
export const runOps = async (ops: Op[]): Promise<void> => {
  await act(async () => {
    applyOps(ops);
  });
  await flush();
};

/** Reset every store + the brain to a pristine empty world (no flush). */
const resetWorldState = (): void => {
  const b = brain();
  for (const key of existingEdgeKeys()) {
    if (b.graph.hasEdge(key)) b.mutate.dropEdge(key);
  }
  for (const id of existingNodeIds()) {
    if (b.graph.hasNode(id)) b.mutate.dropNode(id);
  }
  useHoverStore.getState().clearHovered();
  const sel = useSelectionStore.getState();
  sel.clear("all");
  sel.setInspectedNodeId(null);
  sel.clearDragNodes();
  useOntologyPreviewStore.getState().clearAll();
  useNamedQueryStore.getState().setActiveQuery(null);
  useNamedQueryStore.getState().setAll([]);
  useInteractivePathStore.getState().deactivate();
  clearAllProjectionSources();
  useLabelStore.getState().setDerivationLabelNodeIds(new Set());
  useLabelStore.getState().clear();
  useLabelStore.getState().setShowLabels(true);
  clearPipelineCache();
};

export const resetWorld = async (): Promise<void> => {
  await act(async () => {
    resetWorldState();
  });
  await flush();
};

// Input-state snapshot (for convergence checks).
export interface InputState {
  nodes: Array<{ id: string; label: string }>;
  edges: Array<{ key: string; s: string; t: string }>;
  hover: string[];
  selectionNodes: string[];
  selectionEdges: string[];
  inspected: string | null;
  dragNodes: string[];
  previewNodes: string[];
  previewEdges: string[];
  queries: NamedQuery[];
  activeQueryId: string | null;
  showLabels: boolean;
  /** Path-gesture state (spotlight dim/highlight). */
  pathGesture: { isActive: boolean; startNodeId: string | null };
}

export const captureInputState = (): InputState => {
  const b = brain();
  const nodes: InputState["nodes"] = [];
  b.graph.forEachNode((id) => nodes.push({ id, label: b.getNodeLabel(id) ?? id }));
  const edges: InputState["edges"] = [];
  b.graph.forEachEdge((key, _attrs, s, t) => edges.push({ key, s, t }));
  const sel = useSelectionStore.getState();
  return {
    nodes,
    edges,
    hover: [...useHoverStore.getState().hoveredNodeIds],
    selectionNodes: [...sel.nodes],
    selectionEdges: [...sel.edges],
    inspected: sel.inspectedNodeId,
    dragNodes: [...sel.dragNodes],
    previewNodes: [...useOntologyPreviewStore.getState().previewedNodeIds],
    previewEdges: [...useOntologyPreviewStore.getState().previewedEdgeKeys],
    queries: JSON.parse(JSON.stringify(useNamedQueryStore.getState().queries)) as NamedQuery[],
    activeQueryId: selectActiveQueryId(useNamedQueryStore.getState().queries),
    showLabels: useLabelStore.getState().showLabels,
    pathGesture: {
      isActive: useInteractivePathStore.getState().isActive,
      startNodeId: useInteractivePathStore.getState().startNodeId,
    },
  };
};

/** Force the world to an exact prior input state (topology + all ephemeral inputs). */
export const restoreInputState = async (s: InputState): Promise<void> => {
  await act(async () => {
    resetWorldState();
    const b = brain();
    for (const n of s.nodes) {
      if (!b.graph.hasNode(n.id)) {
        b.mutate.addNode(n.id, { active: true, label: n.label } as unknown as BrainNodeAttributes);
      }
    }
    for (const e of s.edges) {
      if (b.graph.hasNode(e.s) && b.graph.hasNode(e.t) && !b.graph.hasEdge(e.key)) {
        b.mutate.addEdge(e.key, e.s, e.t, EDGE_ATTRS_NEW);
      }
    }
    useNamedQueryStore.getState().setAll(s.queries);
    useNamedQueryStore.getState().setActiveQuery(s.activeQueryId);
    const sel = useSelectionStore.getState();
    sel.applyNodes(new Set(s.selectionNodes), "replace");
    sel.applyEdges(new Set(s.selectionEdges), "replace");
    sel.setInspectedNodeId(s.inspected);
    sel.setDragNodes(new Set(s.dragNodes));
    useHoverStore.getState().setHoveredNode(new Set(s.hover), "replace");
    useOntologyPreviewStore.getState().setPreview(s.previewNodes, s.previewEdges);
    useLabelStore.getState().setShowLabels(s.showLabels);
    if (s.pathGesture.isActive && s.pathGesture.startNodeId) {
      useInteractivePathStore.getState().activate(s.pathGesture.startNodeId);
    } else {
      useInteractivePathStore.getState().deactivate();
    }
  });
  await flush();
};
