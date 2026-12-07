// Manages pending attribute changes and active lerps for the frame sync system; changes are queued from graph events and processed every N frames.

import {
  EDGE_TRANSITION_DURATION_SECONDS,
  EdgeState,
  edgeStateToShaderIndex,
} from "../Edges/edgeConstants";
import { DEFAULT_NODE_STYLES } from "../Nodes/nodeConstants";

import { LerpTransitionQueue } from "./attributeTransitionQueue";
import {
  edgePayloadToInteractionPatch,
  nodePayloadToInteractionPatch,
} from "./graphPayloadToVisualPatch";
import type { NodeUpdateBatch, EdgeUpdateBatch } from "./types";
import {
  createEdgeBatch,
  createNodeBatch,
  resetEdgeBatch,
  resetNodeBatch,
} from "./visualBatch";
import {
  deriveEdgeVisualState,
  deriveNodeVisualState,
  mergeInteractionFlags,
  EDGE_INTERACTION_FLAG_KEYS,
  NODE_INTERACTION_FLAG_KEYS,
  type EdgeInteractionFlags,
  type EdgeInteractionPatch,
  type NodeInteractionFlags,
  type NodeInteractionPatch,
} from "./visualStateReducer";

import type {
  NodeAttributesUpdatedPayload,
  EdgeAttributesUpdatedPayload,
} from "@/entities/brain/store";
import type { NodeStyle, NodeVisualState } from "@/shared/types/visualState";

interface AccumulatorConfig {
  /** Duration in milliseconds over which to lerp attribute changes */
  lerpDurationMs: number;
}

const DEFAULT_CONFIG: AccumulatorConfig = {
  lerpDurationMs: 150,
};

type NodeStyleSnapshot = Omit<NodeStyle, "state">;

interface NodeAttributeHandler {
  lerpable: boolean;
  applyToBatch: (
    batch: NodeUpdateBatch,
    entityId: string,
    value: number,
  ) => void;
  getFromTo: (params: {
    fromStyle: NodeStyleSnapshot;
    toStyle: NodeStyleSnapshot;
    attributeName: string;
    nodeId: string;
    current?: number;
  }) => { from: number; to: number } | null;
}

const nodeAttributeConfigs: Array<{
  name: keyof NodeStyleSnapshot;
  lerpable: boolean;
  from: (style: NodeStyleSnapshot) => number;
  to: (style: NodeStyleSnapshot) => number;
  applyToBatch: NodeAttributeHandler["applyToBatch"];
}> = [
  {
    name: "opacity",
    lerpable: true,
    from: (style) => style.opacity ?? 1,
    to: (style) => style.opacity ?? 1,
    applyToBatch: (batch, entityId, value) => {
      batch.opacities.set(entityId, value);
      batch.needsTextureUpdate = true;
    },
  },
  {
    name: "emissive",
    lerpable: true,
    from: (style) => style.emissive ?? 0,
    to: (style) => style.emissive ?? 0,
    applyToBatch: (batch, entityId, value) => {
      batch.emissives.set(entityId, value);
      batch.needsTextureUpdate = true;
    },
  },
  {
    name: "sizeMultiplier",
    lerpable: true,
    from: (style) => style.sizeMultiplier ?? 1,
    to: (style) => style.sizeMultiplier ?? 1,
    applyToBatch: (batch, entityId, value) => {
      batch.scales.set(entityId, value);
      batch.needsMatrixUpdate = true;
    },
  },
  {
    name: "labelScale",
    lerpable: true,
    from: (style) => style.labelScale ?? 0,
    to: (style) => style.labelScale ?? 0,
    applyToBatch: (batch, entityId, value) => {
      batch.labelScales.set(entityId, value);
      batch.needsLabelUpdate = true;
    },
  },
];

const createNodeAttributeHandlers = (): Record<
  string,
  NodeAttributeHandler
> => {
  return nodeAttributeConfigs.reduce<Record<string, NodeAttributeHandler>>(
    (acc, config) => {
      acc[config.name] = {
        lerpable: config.lerpable,
        getFromTo: ({ fromStyle, toStyle, current }) => ({
          from: current ?? config.from(fromStyle),
          to: config.to(toStyle),
        }),
        applyToBatch: config.applyToBatch,
      };
      return acc;
    },
    {},
  );
};

/**
 * Accumulates attribute changes from events and manages lerp animations.
 */
export class AttributeAccumulator {
  // Node continuous-value lerp queue (opacity/emissive/scale/label).
  private readonly nodeTransitions: LerpTransitionQueue;

  // Track node visual states for style lookups
  private nodeVisualStates = new Map<string, NodeVisualState>();
  private edgeVisualStates = new Map<string, EdgeState>();
  // State each dirty edge is leaving, captured on first change so a burst of
  // intra-frame changes still cross-fades from the last rendered state.
  private edgePrevStates = new Map<string, EdgeState>();
  // Per-edge in-flight cross-fade (from-state + start time), so a reverse interrupt
  // can continue from the current blend instead of popping to a discrete state.
  private edgeFadeFrom = new Map<string, EdgeState>();
  private edgeFadeStart = new Map<string, number>();
  // Per-edge transitionStart override for the next flush, set on a reverse-interrupt retime.
  private edgeStartOverride = new Map<string, number>();
  private nodeInteractionFlags = new Map<string, NodeInteractionFlags>();
  private edgeInteractionFlags = new Map<string, EdgeInteractionFlags>();
  private dirtyEdges = new Set<string>();
  // A stop ring came or went since the last node tick (#236): the dots' texture is written again.
  private ringsDirty = false;
  // Clock time of the most recently flushed edge transition; keeps the on-demand
  // frame loop awake until the GPU cross-fade finishes.
  private lastEdgeTransitionStart = Number.NEGATIVE_INFINITY;
  // Most recent flush clock value, used as "now" when re-timing an interrupt.
  private lastFlushAnimTime = 0;
  private immediateNodeUpdates = new Map<string, Map<string, number>>();

  private nodeAttributeHandlers = createNodeAttributeHandlers();
  private nodeBatch = createNodeBatch();
  private edgeBatch = createEdgeBatch();

  constructor(config: Partial<AccumulatorConfig> = {}) {
    const { lerpDurationMs } = { ...DEFAULT_CONFIG, ...config };
    this.nodeTransitions = new LerpTransitionQueue(lerpDurationMs);
  }

  /** Routes through the shared visual-state reducer so hover/selection/etc. share one path. */
  queueNodeChange(payload: NodeAttributesUpdatedPayload): void {
    const { id, patch } = nodePayloadToInteractionPatch(payload);
    this.updateNodeInteractionState(id, patch);
  }

  /** Delegates to the shared interaction-state reducer for edges. */
  queueEdgeChange(payload: EdgeAttributesUpdatedPayload): void {
    const { id, patch } = edgePayloadToInteractionPatch(payload);
    this.updateEdgeInteractionState(id, patch);
  }

  /** Queue an explicit node attribute change, outside of visual state transitions. */
  queueNodeAttribute(
    nodeId: string,
    attributeName: string,
    to: number,
    from?: number,
  ): void {
    const handler = this.nodeAttributeHandlers[attributeName];
    if (!handler) return;

    const currentValue = this.getNodeValue(nodeId, attributeName);
    const currentStyle = DEFAULT_NODE_STYLES[this.getNodeVisualState(nodeId)];
    const toStyle = {
      ...currentStyle,
      [attributeName]: to,
    } as NodeStyleSnapshot;
    const fallbackFrom = handler.getFromTo({
      fromStyle: currentStyle,
      toStyle,
      attributeName,
      nodeId,
      current: currentValue,
    })?.from;

    const resolvedFrom = from ?? currentValue ?? fallbackFrom ?? to;
    if (resolvedFrom === to) return;

    this.nodeTransitions.setPending(
      nodeId,
      attributeName,
      resolvedFrom,
      to,
      handler.lerpable,
    );
  }

  private queueNodeStyleTransition(
    nodeId: string,
    fromStyle: NodeStyleSnapshot,
    toStyle: NodeStyleSnapshot,
  ): void {
    Object.entries(this.nodeAttributeHandlers).forEach(
      ([attributeName, handler]) => {
        const current = this.getNodeValue(nodeId, attributeName);
        const result = handler.getFromTo({
          fromStyle,
          toStyle,
          attributeName,
          nodeId,
          current,
        });
        if (!result) return;
        const { from, to } = result;
        if (from === to) {
          // Cancel any stale pending/active lerp so it can't drive to the wrong target
          // (fixes rapid hover/unhover flips leaving a node stuck-lit).
          this.nodeTransitions.settle(nodeId, attributeName, to);
          return;
        }
        this.nodeTransitions.setPending(
          nodeId,
          attributeName,
          from,
          to,
          handler.lerpable,
        );
      },
    );
  }

  /** Called every frame; converts pending changes to active lerps. */
  processQueue(): void {
    this.nodeTransitions.processQueue();
  }

  /** @param deltaMs - elapsed time since last frame, in milliseconds */
  tickNodeLerps(deltaMs: number): NodeUpdateBatch {
    const batch = this.nodeBatch;
    resetNodeBatch(batch);

    if (this.ringsDirty) {
      batch.needsTextureUpdate = true;
      this.ringsDirty = false;
    }

    if (this.immediateNodeUpdates.size > 0) {
      for (const [nodeId, updates] of this.immediateNodeUpdates) {
        for (const [attributeName, value] of updates) {
          const handler = this.nodeAttributeHandlers[attributeName];
          if (handler) {
            handler.applyToBatch(batch, nodeId, value);
          }
        }
      }
      this.immediateNodeUpdates.clear();
    }

    this.nodeTransitions.tick(deltaMs, ({ entityId, attributeName, value }) => {
      const handler = this.nodeAttributeHandlers[attributeName];
      if (handler) {
        handler.applyToBatch(batch, entityId, value);
      }
    });

    return batch;
  }

  /** Flushes edges whose visual state changed into the update batch. Edges don't CPU-lerp:
   * the shader cross-fades off the `animTime` uniform, so this is write-once-per-state-change. */
  tickEdgeLerps(animTimeSeconds: number): EdgeUpdateBatch {
    const batch = this.edgeBatch;
    resetEdgeBatch(batch);
    this.lastFlushAnimTime = animTimeSeconds;

    if (this.dirtyEdges.size > 0) {
      this.dirtyEdges.forEach((edgeKey) => {
        const state = this.edgeVisualStates.get(edgeKey) ?? EdgeState.DEFAULT;
        const prevState = this.edgePrevStates.get(edgeKey) ?? state;
        // A reverse interrupt is re-timed into the past so the GPU blend resumes from
        // the currently-displayed point; otherwise it starts now.
        const transitionStart =
          this.edgeStartOverride.get(edgeKey) ?? animTimeSeconds;
        batch.styles.set(edgeKey, {
          state: edgeStateToShaderIndex(state),
          prevState: edgeStateToShaderIndex(prevState),
          transitionStart,
          curvature: 0,
        });
        // Remember this fade so a later interrupt can continue from its blend.
        this.edgeFadeFrom.set(edgeKey, prevState);
        this.edgeFadeStart.set(edgeKey, transitionStart);
      });
      batch.needsStyleUpdate = true;
      this.lastEdgeTransitionStart = animTimeSeconds;
      this.dirtyEdges.clear();
      this.edgePrevStates.clear();
      this.edgeStartOverride.clear();
    }

    return batch;
  }

  /** Whether an edge cross-fade is still in flight; polled to keep on-demand rendering
   * alive until the GPU blend completes. */
  public hasActiveEdgeTransitions(nowSeconds: number): boolean {
    return (
      nowSeconds - this.lastEdgeTransitionStart <
      EDGE_TRANSITION_DURATION_SECONDS
    );
  }

  /** Current value of a node attribute (lerped or immediate). */
  getNodeValue(nodeId: string, attributeName: string): number | undefined {
    return this.nodeTransitions.getValue(nodeId, attributeName);
  }

  getNodeVisualState(nodeId: string): NodeVisualState {
    return this.nodeVisualStates.get(nodeId) ?? "default";
  }

  /** A stop of a shown path (#236): its dot wears the signal ring, whatever its state. */
  isNodePathStop(nodeId: string): boolean {
    return this.nodeInteractionFlags.get(nodeId)?.isPathStop === true;
  }

  getEdgeVisualState(edgeKey: string): EdgeState {
    return this.edgeVisualStates.get(edgeKey) ?? EdgeState.DEFAULT;
  }

  hasEdgeVisualState(edgeKey: string): boolean {
    return this.edgeVisualStates.has(edgeKey);
  }

  hasActiveLerps(): boolean {
    return this.nodeTransitions.hasActiveLerps();
  }

  resetNodeStyleValues(): void {
    this.nodeTransitions.clear();
    this.immediateNodeUpdates.clear();
  }

  /** Clears all state; used when the graph is cleared. */
  clear(): void {
    this.nodeTransitions.clear();
    this.nodeVisualStates.clear();
    this.edgeVisualStates.clear();
    this.edgePrevStates.clear();
    this.edgeFadeFrom.clear();
    this.edgeFadeStart.clear();
    this.edgeStartOverride.clear();
    this.lastEdgeTransitionStart = Number.NEGATIVE_INFINITY;
    this.nodeInteractionFlags.clear();
    this.edgeInteractionFlags.clear();
    this.dirtyEdges.clear();
    this.immediateNodeUpdates.clear();
  }

  removeNode(nodeId: string): void {
    this.nodeTransitions.remove(nodeId);
    this.nodeVisualStates.delete(nodeId);
    this.nodeInteractionFlags.delete(nodeId);
    this.immediateNodeUpdates.delete(nodeId);
  }

  removeEdge(edgeKey: string): void {
    this.edgeVisualStates.delete(edgeKey);
    this.edgePrevStates.delete(edgeKey);
    this.edgeFadeFrom.delete(edgeKey);
    this.edgeFadeStart.delete(edgeKey);
    this.edgeStartOverride.delete(edgeKey);
    this.edgeInteractionFlags.delete(edgeKey);
  }

  /** Single entry point for interaction flags (hover, selection, etc.), guaranteeing one
   * source of truth for visual state transitions. */
  updateNodeInteractionState(
    nodeId: string,
    attrs: NodeInteractionPatch,
  ): void {
    const merged = mergeInteractionFlags<NodeInteractionFlags>(
      NODE_INTERACTION_FLAG_KEYS,
      this.nodeInteractionFlags.get(nodeId),
      attrs,
    );
    if (!merged) return;

    const oldState = this.nodeVisualStates.get(nodeId) ?? "default";
    if (merged.isPathStop !== (this.nodeInteractionFlags.get(nodeId)?.isPathStop === true)) {
      this.ringsDirty = true;
    }
    this.nodeInteractionFlags.set(nodeId, merged);
    const newState = deriveNodeVisualState(merged);

    if (newState !== oldState) {
      this.nodeVisualStates.set(nodeId, newState);
      if (newState === "hidden" || oldState === "hidden") {
        this.applyNodeStyleInstantly(nodeId, DEFAULT_NODE_STYLES[newState]);
      } else {
        this.queueNodeStyleTransition(
          nodeId,
          DEFAULT_NODE_STYLES[oldState],
          DEFAULT_NODE_STYLES[newState],
        );
      }
    }
  }

  /** Public entry for edge interaction flags (hover, selection, previewed, dim, hidden). */
  updateEdgeInteractionState(
    edgeKey: string,
    attrs: EdgeInteractionPatch,
  ): void {
    const merged = mergeInteractionFlags<EdgeInteractionFlags>(
      EDGE_INTERACTION_FLAG_KEYS,
      this.edgeInteractionFlags.get(edgeKey),
      attrs,
    );
    if (!merged) return;

    const oldState = this.edgeVisualStates.get(edgeKey) ?? EdgeState.DEFAULT;
    this.edgeInteractionFlags.set(edgeKey, merged);
    const newState = deriveEdgeVisualState(merged);

    if (newState !== oldState) {
      // Capture the leaving state once per flush cycle so A→B→C within a frame still
      // cross-fades from the last rendered state (A), not the churn.
      if (!this.dirtyEdges.has(edgeKey)) {
        this.edgePrevStates.set(edgeKey, oldState);
        this.retimeReverseInterrupt(edgeKey, newState);
      }
      this.edgeVisualStates.set(edgeKey, newState);
      this.dirtyEdges.add(edgeKey);
    }
  }

  /** When a transition reverses one still mid cross-fade (e.g. HOVERED→DEFAULT interrupting
   * DEFAULT→HOVERED), back-dates `transitionStart` to `now - (1-b)*duration` so the GPU blend
   * continues from the current point (b) instead of popping. Non-reverse interrupts fall
   * through to a fresh transition. */
  private retimeReverseInterrupt(edgeKey: string, newState: EdgeState): void {
    this.edgeStartOverride.delete(edgeKey);

    const fadeFrom = this.edgeFadeFrom.get(edgeKey);
    const fadeStart = this.edgeFadeStart.get(edgeKey);
    if (fadeFrom === undefined || fadeStart === undefined) return;
    if (newState !== fadeFrom) return; // not a reverse

    const duration = EDGE_TRANSITION_DURATION_SECONDS;
    const blend = (this.lastFlushAnimTime - fadeStart) / duration;
    if (blend <= 0 || blend >= 1) return; // not in flight → fresh transition

    this.edgeStartOverride.set(
      edgeKey,
      this.lastFlushAnimTime - (1 - blend) * duration,
    );
  }

  private applyNodeStyleInstantly(
    nodeId: string,
    toStyle: NodeStyleSnapshot,
  ): void {
    this.nodeTransitions.removeInFlight(nodeId);

    // Save to immediateNodeUpdates so tickNodeLerps applies it next frame, and set the
    // current value immediately.
    let updatesMap = this.immediateNodeUpdates.get(nodeId);
    if (!updatesMap) {
      updatesMap = new Map();
      this.immediateNodeUpdates.set(nodeId, updatesMap);
    }

    Object.entries(toStyle).forEach(([attributeName, value]) => {
      if (typeof value === "number") {
        this.nodeTransitions.setValue(nodeId, attributeName, value);
        updatesMap!.set(attributeName, value);
      }
    });
  }
}
