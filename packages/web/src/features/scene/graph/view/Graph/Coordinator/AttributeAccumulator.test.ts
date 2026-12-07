import { describe, expect, it } from "vitest";

import type { BrainLinkAttributes } from "@/entities/brain/model/graphologyBrain";
import type { EdgeAttributesUpdatedPayload } from "@/entities/brain/store";
import { AttributeAccumulator } from "@/features/scene/graph/view/Graph/Coordinator/AttributeAccumulator";
import {
  EdgeState,
  edgeStateToShaderIndex,
} from "@/features/scene/graph/view/Graph/Edges/edgeConstants";

describe("AttributeAccumulator visual-state composition", () => {
  it("restores preview state after direct hover ends", () => {
    const accumulator = new AttributeAccumulator();

    accumulator.updateNodeInteractionState("node-1", { isPreviewed: true });
    expect(accumulator.getNodeVisualState("node-1")).toBe("previewed");

    accumulator.updateNodeInteractionState("node-1", { isHovered: true });
    expect(accumulator.getNodeVisualState("node-1")).toBe("hovered");

    accumulator.updateNodeInteractionState("node-1", { isHovered: false });
    expect(accumulator.getNodeVisualState("node-1")).toBe("previewed");
  });

  it("resolves hovered edges and restores prior state when hover ends", () => {
    const accumulator = new AttributeAccumulator();

    accumulator.updateEdgeInteractionState("edge-1", { isHovered: true });
    expect(accumulator.getEdgeVisualState("edge-1")).toBe(EdgeState.HOVERED);

    accumulator.updateEdgeInteractionState("edge-1", { isHovered: false });
    expect(accumulator.getEdgeVisualState("edge-1")).toBe(EdgeState.DEFAULT);
  });

  it("orders edge states hidden > active > hovered > dimmed", () => {
    const accumulator = new AttributeAccumulator();

    accumulator.updateEdgeInteractionState("edge-1", {
      isDimmed: true,
      isHovered: true,
      isActive: true,
    });
    expect(accumulator.getEdgeVisualState("edge-1")).toBe(EdgeState.ACTIVE);

    accumulator.updateEdgeInteractionState("edge-1", { isHidden: true });
    expect(accumulator.getEdgeVisualState("edge-1")).toBe(EdgeState.HIDDEN);

    accumulator.updateEdgeInteractionState("edge-1", {
      isHidden: false,
      isActive: false,
    });
    expect(accumulator.getEdgeVisualState("edge-1")).toBe(EdgeState.HOVERED);
  });

  it("emits edge style batches for hover changes", () => {
    const accumulator = new AttributeAccumulator();

    accumulator.updateEdgeInteractionState("edge-1", { isHovered: true });
    accumulator.processQueue();
    const batch = accumulator.tickEdgeLerps(10);

    expect(batch.needsStyleUpdate).toBe(true);
    expect(batch.styles.get("edge-1")).toEqual({
      state: edgeStateToShaderIndex(EdgeState.HOVERED),
      prevState: edgeStateToShaderIndex(EdgeState.DEFAULT),
      transitionStart: 10,
      curvature: 0,
    });
  });

  it("cross-fades from the last rendered state across intra-frame churn", () => {
    const accumulator = new AttributeAccumulator();

    // DEFAULT -> ACTIVE -> HOVERED before a single flush: prev must stay DEFAULT.
    accumulator.updateEdgeInteractionState("edge-1", { isActive: true });
    accumulator.updateEdgeInteractionState("edge-1", {
      isActive: false,
      isHovered: true,
    });
    const batch = accumulator.tickEdgeLerps(5);

    expect(batch.styles.get("edge-1")).toEqual({
      state: edgeStateToShaderIndex(EdgeState.HOVERED),
      prevState: edgeStateToShaderIndex(EdgeState.DEFAULT),
      transitionStart: 5,
      curvature: 0,
    });
  });

  it("re-times a reverse interrupt to continue from the current blend", () => {
    const accumulator = new AttributeAccumulator();

    // DEFAULT -> HOVERED starts at t=0.
    accumulator.updateEdgeInteractionState("edge-1", { isHovered: true });
    accumulator.tickEdgeLerps(0);

    // Halfway through the 0.3s fade (b=0.5), hover ends → HOVERED -> DEFAULT.
    accumulator.tickEdgeLerps(0.15);
    accumulator.updateEdgeInteractionState("edge-1", { isHovered: false });
    const batch = accumulator.tickEdgeLerps(0.15);

    // The reversed fade is back-dated so its blend resumes at 1 - 0.5 = 0.5,
    // matching the displayed appearance instead of popping to full HOVERED.
    expect(batch.styles.get("edge-1")).toEqual({
      state: edgeStateToShaderIndex(EdgeState.DEFAULT),
      prevState: edgeStateToShaderIndex(EdgeState.HOVERED),
      transitionStart: 0,
      curvature: 0,
    });
  });

  it("starts a fresh transition once the prior fade has completed", () => {
    const accumulator = new AttributeAccumulator();

    accumulator.updateEdgeInteractionState("edge-1", { isHovered: true });
    accumulator.tickEdgeLerps(0);

    // Fade fully completes (well past the 0.3s duration) before hover ends.
    accumulator.tickEdgeLerps(1);
    accumulator.updateEdgeInteractionState("edge-1", { isHovered: false });
    const batch = accumulator.tickEdgeLerps(1);

    // No in-flight blend to preserve → transition starts at the current clock.
    expect(batch.styles.get("edge-1")).toEqual({
      state: edgeStateToShaderIndex(EdgeState.DEFAULT),
      prevState: edgeStateToShaderIndex(EdgeState.HOVERED),
      transitionStart: 1,
      curvature: 0,
    });
  });

  it("does not emit a style update when the edge state is unchanged", () => {
    const accumulator = new AttributeAccumulator();

    accumulator.updateEdgeInteractionState("edge-1", { isHovered: true });
    accumulator.tickEdgeLerps(1);
    // Re-entering the same state is a no-op.
    accumulator.updateEdgeInteractionState("edge-1", { isHovered: true });
    const batch = accumulator.tickEdgeLerps(2);

    expect(batch.needsStyleUpdate).toBe(false);
    expect(batch.styles.size).toBe(0);
  });

  it("does not leave a node lit after a same-frame hover→unhover flip", () => {
    const accumulator = new AttributeAccumulator();

    // Node starts settled at the default appearance (emissive 0).
    accumulator.updateNodeInteractionState("node-1", { isHovered: true });
    accumulator.updateNodeInteractionState("node-1", { isHovered: false });
    accumulator.processQueue();
    accumulator.tickNodeLerps(500);
    expect(accumulator.getNodeVisualState("node-1")).toBe("default");
    expect(accumulator.getNodeValue("node-1", "emissive")).toBe(0);

    // Rapid flip WITHIN one frame (no processQueue/tick between the two writes):
    // hover queues default→hovered (emissive 0→1.5); unhover then finds
    // from === to (current 0 === default target 0) and must cancel the stale
    // pending rather than leave it to animate the node bright.
    accumulator.updateNodeInteractionState("node-1", { isHovered: true });
    accumulator.updateNodeInteractionState("node-1", { isHovered: false });

    // Drive frames to completion. The node must stay dark (default), not creep to
    // the hovered emissive of 1.5.
    accumulator.processQueue();
    accumulator.tickNodeLerps(500);

    expect(accumulator.getNodeVisualState("node-1")).toBe("default");
    expect(accumulator.getNodeValue("node-1", "emissive")).toBe(0);
  });

  it("keeps a node lit after a same-frame unhover→rehover flip", () => {
    const accumulator = new AttributeAccumulator();

    // Settle the node at the hovered appearance (emissive 1.5).
    accumulator.updateNodeInteractionState("node-1", { isHovered: true });
    accumulator.processQueue();
    accumulator.tickNodeLerps(500);
    expect(accumulator.getNodeValue("node-1", "emissive")).toBe(1.5);

    // The mirror flip: unhover queues hovered→default (1.5→0); rehover then finds
    // from === to (current 1.5 === hovered target 1.5) and must cancel the stale
    // 1.5→0 pending so the node does not go dark while its state reads hovered.
    accumulator.updateNodeInteractionState("node-1", { isHovered: false });
    accumulator.updateNodeInteractionState("node-1", { isHovered: true });

    accumulator.processQueue();
    accumulator.tickNodeLerps(500);

    expect(accumulator.getNodeVisualState("node-1")).toBe("hovered");
    expect(accumulator.getNodeValue("node-1", "emissive")).toBe(1.5);
  });

  it("clears cached node style values without clearing visual state", () => {
    const accumulator = new AttributeAccumulator();

    accumulator.updateNodeInteractionState("node-1", { isHovered: true });
    accumulator.processQueue();
    accumulator.tickNodeLerps(200);

    expect(accumulator.getNodeVisualState("node-1")).toBe("hovered");
    expect(accumulator.getNodeValue("node-1", "emissive")).toBeDefined();

    accumulator.resetNodeStyleValues();

    expect(accumulator.getNodeVisualState("node-1")).toBe("hovered");
    expect(accumulator.getNodeValue("node-1", "emissive")).toBeUndefined();
    expect(accumulator.hasActiveLerps()).toBe(false);
  });
});

/** An edge's attribute event as the brain sends it: `attributes` is the edge's full set. */
const edgeEvent = (
  attributes: Partial<BrainLinkAttributes>,
  change: { type: "set" | "remove"; name: keyof BrainLinkAttributes } | { type: "merge" } = { type: "merge" },
): EdgeAttributesUpdatedPayload =>
  ({
    key: "a-b",
    attributes: { id: "a-b", source: "a", target: "b", type: "link", active: true, ...attributes },
    ...(change.type === "merge" ? { type: "merge", data: attributes } : change),
  }) as unknown as EdgeAttributesUpdatedPayload;

describe("a route link reaches the path look through the accumulator (#231)", () => {
  it("draws an isPath edge in the PATH state and writes it to the edge batch", () => {
    const accumulator = new AttributeAccumulator();

    accumulator.queueEdgeChange(edgeEvent({ isPath: true, isHighlighted: true }));
    expect(accumulator.getEdgeVisualState("a-b")).toBe(EdgeState.PATH);

    accumulator.processQueue();
    const batch = accumulator.tickEdgeLerps(5);
    expect(batch.styles.get("a-b")?.state).toBe(edgeStateToShaderIndex(EdgeState.PATH));
  });

  it("keeps the path look on a selected route link and gives way to hover", () => {
    const accumulator = new AttributeAccumulator();

    accumulator.queueEdgeChange(edgeEvent({ isPath: true, isActive: true }));
    expect(accumulator.getEdgeVisualState("a-b")).toBe(EdgeState.PATH);

    accumulator.queueEdgeChange(edgeEvent({ isPath: true, isActive: true, isHovered: true }));
    expect(accumulator.getEdgeVisualState("a-b")).toBe(EdgeState.HOVERED);

    accumulator.queueEdgeChange(edgeEvent({ isPath: true, isActive: true, isHovered: false }));
    expect(accumulator.getEdgeVisualState("a-b")).toBe(EdgeState.PATH);
  });

  it("returns the link to its rest state when the path goes, set false or removed", () => {
    const accumulator = new AttributeAccumulator();

    accumulator.queueEdgeChange(edgeEvent({ isPath: true }));
    accumulator.queueEdgeChange(edgeEvent({ isPath: false }));
    expect(accumulator.getEdgeVisualState("a-b")).toBe(EdgeState.DEFAULT);

    accumulator.queueEdgeChange(edgeEvent({ isPath: true, isActive: true }));
    accumulator.queueEdgeChange(edgeEvent({ isActive: true }, { type: "remove", name: "isPath" }));
    expect(accumulator.getEdgeVisualState("a-b")).toBe(EdgeState.ACTIVE);
  });
});
