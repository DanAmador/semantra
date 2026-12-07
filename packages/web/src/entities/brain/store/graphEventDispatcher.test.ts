import { describe, expect, it, vi } from "vitest";

import {
  createGraphEventDispatcher,
  type EdgeAttributesUpdatedPayload,
  type GraphEventsHandlers,
  type NodeAttributesUpdatedPayload,
  type StructuralChangePayload,
} from "@/entities/brain/store/graphEventDispatcher";

type EventName = keyof Omit<GraphEventsHandlers, "structuralChange">;

interface FakeNodeAttributes {
  active?: boolean;
  isCollapsed?: boolean;
}

interface FakeEdgeAttributes {
  active?: boolean;
}

class FakeBrain {
  readonly listeners = new Map<string, Set<(payload?: unknown) => void>>();
  readonly nodeState = new Map<string, FakeNodeAttributes>();
  readonly edgeState = new Map<string, FakeEdgeAttributes>();

  readonly graph = {
    forEachNode: (callback: (nodeId: string, attrs: FakeNodeAttributes) => void) => {
      this.nodeState.forEach((attrs, nodeId) => callback(nodeId, attrs));
    },
    forEachEdge: (callback: (edgeKey: string, attrs: FakeEdgeAttributes) => void) => {
      this.edgeState.forEach((attrs, edgeKey) => callback(edgeKey, attrs));
    },
  };

  readonly on = vi.fn((event: string, handler: (payload?: unknown) => void) => {
    let handlers = this.listeners.get(event);
    if (!handlers) {
      handlers = new Set();
      this.listeners.set(event, handlers);
    }
    handlers.add(handler);
  });

  readonly off = vi.fn((event: string, handler: (payload?: unknown) => void) => {
    const handlers = this.listeners.get(event);
    if (!handlers) {
      return;
    }
    handlers.delete(handler);
    if (handlers.size === 0) {
      this.listeners.delete(event);
    }
  });

  emit(event: EventName, payload?: unknown) {
    const handlers = this.listeners.get(event);
    if (!handlers) {
      return;
    }

    handlers.forEach((handler) => handler(payload));
  }

  listenerCount(event: EventName) {
    return this.listeners.get(event)?.size ?? 0;
  }
}

const createSubscription = (
  handlers: GraphEventsHandlers
): {
  getHandlers: () => GraphEventsHandlers;
  directEvents: Set<EventName>;
  wantsStructural: boolean;
} => {
  const directEvents = new Set<EventName>();
  (
    [
      "nodeAdded",
      "nodeDropped",
      "edgeAdded",
      "edgeDropped",
      "cleared",
      "edgesCleared",
      "nodeAttributesUpdated",
      "edgeAttributesUpdated",
      "eachNodeAttributesUpdated",
      "eachEdgeAttributesUpdated",
    ] satisfies EventName[]
  ).forEach((event) => {
    if (typeof handlers[event] === "function") {
      directEvents.add(event);
    }
  });

  return {
    getHandlers: () => handlers,
    directEvents,
    wantsStructural: typeof handlers.structuralChange === "function",
  };
};

describe("graphEventDispatcher", () => {
  it("shares a single edgeAttributesUpdated brain listener across direct subscribers", () => {
    const brain = new FakeBrain();
    const dispatcher = createGraphEventDispatcher(brain as never);
    const first = vi.fn();
    const second = vi.fn();

    const unsubscribeFirst = dispatcher.subscribe(
      createSubscription({ edgeAttributesUpdated: first })
    );
    const unsubscribeSecond = dispatcher.subscribe(
      createSubscription({ edgeAttributesUpdated: second })
    );

    expect(brain.on).toHaveBeenCalledTimes(1);
    expect(brain.on).toHaveBeenCalledWith(
      "edgeAttributesUpdated",
      expect.any(Function)
    );
    expect(brain.listenerCount("edgeAttributesUpdated")).toBe(1);

    const payload: EdgeAttributesUpdatedPayload = {
      type: "merge",
      key: "e-1",
      attributes: { active: true } as never,
      data: { active: true } as never,
    };

    brain.emit("edgeAttributesUpdated", payload);

    expect(first).toHaveBeenCalledWith(payload);
    expect(second).toHaveBeenCalledWith(payload);

    unsubscribeFirst();
    expect(brain.listenerCount("edgeAttributesUpdated")).toBe(1);

    unsubscribeSecond();
    expect(brain.listenerCount("edgeAttributesUpdated")).toBe(0);
    expect(brain.off).toHaveBeenCalledWith(
      "edgeAttributesUpdated",
      expect.any(Function)
    );
  });

  it("shares structural dependency listeners across structural subscribers", () => {
    const brain = new FakeBrain();
    brain.edgeState.set("e-1", { active: true });
    brain.nodeState.set("n-1", { active: true, isCollapsed: false });
    const dispatcher = createGraphEventDispatcher(brain as never);

    const unsubscribeFirst = dispatcher.subscribe(
      createSubscription({ structuralChange: vi.fn() })
    );
    const unsubscribeSecond = dispatcher.subscribe(
      createSubscription({ structuralChange: vi.fn() })
    );

    expect(brain.listenerCount("edgeAttributesUpdated")).toBe(1);
    expect(brain.listenerCount("nodeAttributesUpdated")).toBe(1);
    expect(brain.listenerCount("nodeAdded")).toBe(1);
    expect(brain.listenerCount("edgeDropped")).toBe(1);

    unsubscribeFirst();
    expect(brain.listenerCount("edgeAttributesUpdated")).toBe(1);

    unsubscribeSecond();
    expect(brain.listenerCount("edgeAttributesUpdated")).toBe(0);
    expect(brain.listenerCount("nodeAttributesUpdated")).toBe(0);
  });

  it("fans out direct and structural handlers from one underlying listener", () => {
    const brain = new FakeBrain();
    brain.edgeState.set("e-1", { active: true });
    const dispatcher = createGraphEventDispatcher(brain as never);
    const direct = vi.fn();
    const structural = vi.fn();

    dispatcher.subscribe(
      createSubscription({
        edgeAttributesUpdated: direct,
        structuralChange: structural,
      })
    );

    const payload: EdgeAttributesUpdatedPayload = {
      type: "merge",
      key: "e-1",
      attributes: { active: false } as never,
      data: { active: false } as never,
    };

    brain.emit("edgeAttributesUpdated", payload);

    expect(brain.listenerCount("edgeAttributesUpdated")).toBe(1);
    expect(direct).toHaveBeenCalledWith(payload);
    expect(structural).toHaveBeenCalledWith({
      type: "activeChanged",
      entityType: "edge",
      key: "e-1",
    } satisfies StructuralChangePayload);
  });

  it("emits structural transitions once and resets state after drops and clears", () => {
    const brain = new FakeBrain();
    brain.nodeState.set("n-1", { active: true, isCollapsed: false });
    brain.edgeState.set("e-1", { active: true });
    const dispatcher = createGraphEventDispatcher(brain as never);
    const structural = vi.fn();

    dispatcher.subscribe(createSubscription({ structuralChange: structural }));

    brain.emit("nodeAttributesUpdated", {
      type: "merge",
      key: "n-1",
      attributes: { isCollapsed: true } as never,
      data: { isCollapsed: true } as never,
    } satisfies NodeAttributesUpdatedPayload);

    brain.emit("edgeAttributesUpdated", {
      type: "merge",
      key: "e-1",
      attributes: { active: false } as never,
      data: { active: false } as never,
    } satisfies EdgeAttributesUpdatedPayload);

    brain.emit("nodeDropped", {
      key: "n-1",
      attributes: { active: true } as never,
    });

    brain.emit("nodeAttributesUpdated", {
      type: "merge",
      key: "n-1",
      attributes: { isCollapsed: true } as never,
      data: { isCollapsed: true } as never,
    } satisfies NodeAttributesUpdatedPayload);

    brain.emit("cleared");

    brain.emit("edgeAttributesUpdated", {
      type: "merge",
      key: "e-1",
      attributes: { active: true } as never,
      data: { active: true } as never,
    } satisfies EdgeAttributesUpdatedPayload);

    expect(structural).toHaveBeenNthCalledWith(1, {
      type: "collapsedChanged",
      entityType: "node",
      key: "n-1",
    });
    expect(structural).toHaveBeenNthCalledWith(2, {
      type: "activeChanged",
      entityType: "edge",
      key: "e-1",
    });
    expect(structural).toHaveBeenNthCalledWith(3, {
      type: "nodeDropped",
      entityType: "node",
      key: "n-1",
    });
    expect(structural).toHaveBeenNthCalledWith(4, {
      type: "collapsedChanged",
      entityType: "node",
      key: "n-1",
    });
    expect(structural).toHaveBeenNthCalledWith(5, { type: "cleared" });
    expect(structural).toHaveBeenCalledTimes(5);
  });

  it("derives node activeChanged from a bulk eachNodeAttributesUpdated(active) and keeps the state map fresh", () => {
    const brain = new FakeBrain();
    brain.nodeState.set("n-1", { active: true });
    brain.nodeState.set("n-2", { active: true });
    const dispatcher = createGraphEventDispatcher(brain as never);
    const structural = vi.fn();

    dispatcher.subscribe(createSubscription({ structuralChange: structural }));

    // Bulk paint flips n-1 → inactive, leaves n-2 active.
    brain.nodeState.set("n-1", { active: false });
    brain.emit("eachNodeAttributesUpdated", { hints: { attributes: ["active"] } });

    expect(structural).toHaveBeenCalledTimes(1);
    expect(structural).toHaveBeenCalledWith({
      type: "activeChanged",
      entityType: "node",
      key: "n-1",
    } satisfies StructuralChangePayload);

    // A subsequent per-item toggle back to active must diff correctly against
    // the map updated by the bulk pass (proves the map isn't stale).
    structural.mockClear();
    brain.nodeState.set("n-1", { active: true });
    brain.emit("nodeAttributesUpdated", {
      type: "merge",
      key: "n-1",
      attributes: { active: true } as never,
      data: { active: true } as never,
    } satisfies NodeAttributesUpdatedPayload);

    expect(structural).toHaveBeenCalledTimes(1);
    expect(structural).toHaveBeenCalledWith({
      type: "activeChanged",
      entityType: "node",
      key: "n-1",
    } satisfies StructuralChangePayload);
  });

  it("does NOT scan or emit for a pure-paint bulk eachNodeAttributesUpdated(isDimmed)", () => {
    const brain = new FakeBrain();
    brain.nodeState.set("n-1", { active: true });
    const dispatcher = createGraphEventDispatcher(brain as never);
    const structural = vi.fn();
    const forEachNodeSpy = vi.spyOn(brain.graph, "forEachNode");

    dispatcher.subscribe(createSubscription({ structuralChange: structural }));
    forEachNodeSpy.mockClear();

    brain.emit("eachNodeAttributesUpdated", { hints: { attributes: ["isDimmed"] } });

    expect(structural).not.toHaveBeenCalled();
    expect(forEachNodeSpy).not.toHaveBeenCalled();
  });

  it("derives edge activeChanged from a bulk eachEdgeAttributesUpdated(active)", () => {
    const brain = new FakeBrain();
    brain.edgeState.set("e-1", { active: true });
    brain.edgeState.set("e-2", { active: false });
    const dispatcher = createGraphEventDispatcher(brain as never);
    const structural = vi.fn();

    dispatcher.subscribe(createSubscription({ structuralChange: structural }));

    // Bulk mask flips e-1 → inactive, leaves e-2 inactive (no change).
    brain.edgeState.set("e-1", { active: false });
    brain.emit("eachEdgeAttributesUpdated", { hints: { attributes: ["active"] } });

    expect(structural).toHaveBeenCalledTimes(1);
    expect(structural).toHaveBeenCalledWith({
      type: "activeChanged",
      entityType: "edge",
      key: "e-1",
    } satisfies StructuralChangePayload);
  });
});
