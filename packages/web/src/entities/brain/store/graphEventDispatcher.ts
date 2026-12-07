import type {
  GraphEvents,
  AttributeUpdatePayload,
  GraphEventHandler,
} from "@semantra/core";
import { isEntityCollapsed, PAINT_ATTRIBUTE_KEYS } from "@semantra/core";

// Invariant: pure visual paint keys must never overlap with structural keys like isCollapsed.
// `active` is a special case: structural here but version-silent in core.
const purelyVisualPaintKeys = new Set(PAINT_ATTRIBUTE_KEYS);
purelyVisualPaintKeys.delete("active");
if (purelyVisualPaintKeys.has("isCollapsed")) {
  throw new Error("Structural isCollapsed attribute is incorrectly classified as a paint/style key.");
}

import type {
  BrainLinkAttributes,
  BrainNodeAttributes,
  GraphologyBrain,
} from "@/entities/brain/model/graphologyBrain";
import { isEntityActive } from "@/shared/lib/graphAttrHelpers";


type GraphEventsType = GraphEvents<BrainNodeAttributes, BrainLinkAttributes>;

export type NodeAddedPayload = Parameters<GraphEventsType["nodeAdded"]>[0];
export type NodeDroppedPayload = Parameters<GraphEventsType["nodeDropped"]>[0];
export type EdgeAddedPayload = Parameters<GraphEventsType["edgeAdded"]>[0];
export type EdgeDroppedPayload = Parameters<GraphEventsType["edgeDropped"]>[0];
export type NodeAttributesUpdatedPayload =
  AttributeUpdatePayload<BrainNodeAttributes>;
export type EdgeAttributesUpdatedPayload =
  AttributeUpdatePayload<BrainLinkAttributes>;
export type EachNodeAttributesUpdatedPayload =
  Parameters<GraphEventsType["eachNodeAttributesUpdated"]>[0];
export type EachEdgeAttributesUpdatedPayload =
  Parameters<GraphEventsType["eachEdgeAttributesUpdated"]>[0];

export interface StructuralChangePayload {
  type:
    | "nodeAdded"
    | "nodeDropped"
    | "edgeAdded"
    | "edgeDropped"
    | "cleared"
    | "activeChanged"
    | "collapsedChanged";
  entityType?: "node" | "edge";
  key?: string;
}

export interface GraphEventsHandlers {
  nodeAdded?: GraphEventsType["nodeAdded"];
  nodeDropped?: GraphEventsType["nodeDropped"];
  edgeAdded?: GraphEventsType["edgeAdded"];
  edgeDropped?: GraphEventsType["edgeDropped"];
  cleared?: GraphEventsType["cleared"];
  edgesCleared?: GraphEventsType["edgesCleared"];
  nodeAttributesUpdated?: GraphEventsType["nodeAttributesUpdated"];
  edgeAttributesUpdated?: GraphEventsType["edgeAttributesUpdated"];
  eachNodeAttributesUpdated?: GraphEventsType["eachNodeAttributesUpdated"];
  eachEdgeAttributesUpdated?: GraphEventsType["eachEdgeAttributesUpdated"];
  structuralChange?: (payload: StructuralChangePayload) => void;
}

export type GraphEventKey = keyof Omit<GraphEventsHandlers, "structuralChange">;

interface GraphEventSubscriptionSpec {
  directEvents: Set<GraphEventKey>;
  getHandlers: () => GraphEventsHandlers;
  wantsStructural: boolean;
}

interface GraphEventSubscriber extends GraphEventSubscriptionSpec {
  id: symbol;
}

type StructuralDependencyKey =
  | "nodeAdded"
  | "nodeDropped"
  | "edgeAdded"
  | "edgeDropped"
  | "cleared"
  | "nodeAttributesUpdated"
  | "edgeAttributesUpdated"
  | "eachNodeAttributesUpdated"
  | "eachEdgeAttributesUpdated";

const DIRECT_EVENT_KEYS = [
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
] as const satisfies readonly GraphEventKey[];

const STRUCTURAL_DEPENDENCY_KEYS = [
  "nodeAdded",
  "nodeDropped",
  "edgeAdded",
  "edgeDropped",
  "cleared",
  "nodeAttributesUpdated",
  "edgeAttributesUpdated",
  "eachNodeAttributesUpdated",
  "eachEdgeAttributesUpdated",
] as const satisfies readonly StructuralDependencyKey[];

const STRUCTURAL_DEPENDENCY_SET = new Set<GraphEventKey>(
  STRUCTURAL_DEPENDENCY_KEYS
);

const dispatchers = new WeakMap<GraphologyBrain, GraphEventDispatcher>();

export const getGraphEventSubscriptionSpec = (
  handlers: GraphEventsHandlers
): Omit<GraphEventSubscriptionSpec, "getHandlers"> => {
  const directEvents = new Set<GraphEventKey>();

  for (const event of DIRECT_EVENT_KEYS) {
    const handler = handlers[event];
    if (typeof handler === "function") {
      directEvents.add(event);
    }
  }

  return {
    directEvents,
    wantsStructural: typeof handlers.structuralChange === "function",
  };
};

export const getGraphEventSubscriptionKey = (
  handlers: GraphEventsHandlers
): string => {
  const { directEvents, wantsStructural } =
    getGraphEventSubscriptionSpec(handlers);
  const keys = [...directEvents] as string[];
  if (wantsStructural) {
    keys.push("structuralChange");
  }
  keys.sort();
  return keys.join(",");
};

export const subscribeGraphEvents = (
  brain: GraphologyBrain,
  spec: GraphEventSubscriptionSpec
): (() => void) => {
  if (spec.directEvents.size === 0 && !spec.wantsStructural) {
    return () => {};
  }

  let dispatcher = dispatchers.get(brain);
  if (!dispatcher) {
    dispatcher = createGraphEventDispatcher(brain);
    dispatchers.set(brain, dispatcher);
  }

  return dispatcher.subscribe(spec);
};

export interface GraphEventDispatcher {
  subscribe(spec: GraphEventSubscriptionSpec): () => void;
}

export const createGraphEventDispatcher = (
  brain: GraphologyBrain
): GraphEventDispatcher => {
  const subscribers = new Map<symbol, GraphEventSubscriber>();
  const directEventCounts = new Map<GraphEventKey, number>();
  const attachedListeners = new Map<GraphEventKey, GraphEventHandler<
    BrainNodeAttributes,
    BrainLinkAttributes,
    GraphEventKey
  >>();

  for (const event of DIRECT_EVENT_KEYS) {
    directEventCounts.set(event, 0);
  }

  let structuralSubscriberCount = 0;
  const previousNodeActiveStates = new Map<string, boolean>();
  const previousNodeCollapsedStates = new Map<string, boolean>();
  const previousEdgeActiveStates = new Map<string, boolean>();

  const emitStructuralChange = (payload: StructuralChangePayload) => {
    if (structuralSubscriberCount === 0) {
      return;
    }

    for (const subscriber of subscribers.values()) {
      if (!subscriber.wantsStructural) {
        continue;
      }
      subscriber.getHandlers().structuralChange?.(payload);
    }
  };

  const dispatchDirectEvent = (event: GraphEventKey, payload: unknown) => {
    for (const subscriber of subscribers.values()) {
      if (!subscriber.directEvents.has(event)) {
        continue;
      }

      const handler = subscriber.getHandlers()[event] as
        | ((payload: unknown) => void)
        | undefined;

      handler?.(payload);
    }
  };

  const resetStructuralState = () => {
    previousNodeActiveStates.clear();
    previousNodeCollapsedStates.clear();
    previousEdgeActiveStates.clear();
  };

  const seedStructuralState = () => {
    resetStructuralState();

    const graph = brain.graph;
    graph.forEachNode((nodeId, attrs) => {
      previousNodeActiveStates.set(
        String(nodeId),
        isEntityActive(attrs)
      );
      previousNodeCollapsedStates.set(
        String(nodeId),
        isEntityCollapsed(attrs)
      );
    });
    graph.forEachEdge((edgeKey, attrs) => {
      previousEdgeActiveStates.set(
        String(edgeKey),
        isEntityActive(attrs)
      );
    });
  };

  // Emits `activeChanged` only on a genuine transition; first-seen (unseeded) records a baseline without emitting.
  const trackActive = (
    states: Map<string, boolean>,
    entityType: "node" | "edge",
    key: string,
    attrs: Parameters<typeof isEntityActive>[0]
  ) => {
    const previousActive = states.get(key);
    const nextActive = isEntityActive(attrs);
    if (previousActive !== undefined && previousActive !== nextActive) {
      emitStructuralChange({ type: "activeChanged", entityType, key });
    }
    states.set(key, nextActive);
  };

  // Nodes only. Unlike `trackActive`, unseeded defaults to `false`, so first collapse of a new node IS a change.
  const trackCollapsed = (
    key: string,
    attrs: Parameters<typeof isEntityCollapsed>[0]
  ) => {
    const previousCollapsed = previousNodeCollapsedStates.get(key) ?? false;
    const nextCollapsed = isEntityCollapsed(attrs);
    if (previousCollapsed !== nextCollapsed) {
      emitStructuralChange({ type: "collapsedChanged", entityType: "node", key });
    }
    previousNodeCollapsedStates.set(key, nextCollapsed);
  };

  const dispatchStructuralEvent = (
    event: StructuralDependencyKey,
    payload: unknown
  ) => {
    if (structuralSubscriberCount === 0) {
      return;
    }

    switch (event) {
      case "nodeAdded": {
        const typedPayload = payload as NodeAddedPayload;
        emitStructuralChange({
          type: "nodeAdded",
          entityType: "node",
          key: String(typedPayload.key),
        });
        return;
      }
      case "nodeDropped": {
        const typedPayload = payload as NodeDroppedPayload;
        const nodeId = String(typedPayload.key);
        emitStructuralChange({
          type: "nodeDropped",
          entityType: "node",
          key: nodeId,
        });
        previousNodeActiveStates.delete(nodeId);
        previousNodeCollapsedStates.delete(nodeId);
        return;
      }
      case "edgeAdded": {
        const typedPayload = payload as EdgeAddedPayload;
        emitStructuralChange({
          type: "edgeAdded",
          entityType: "edge",
          key: String(typedPayload.key),
        });
        return;
      }
      case "edgeDropped": {
        const typedPayload = payload as EdgeDroppedPayload;
        const edgeKey = String(typedPayload.key);
        emitStructuralChange({
          type: "edgeDropped",
          entityType: "edge",
          key: edgeKey,
        });
        previousEdgeActiveStates.delete(edgeKey);
        return;
      }
      case "cleared": {
        emitStructuralChange({ type: "cleared" });
        resetStructuralState();
        return;
      }
      case "nodeAttributesUpdated": {
        const typedPayload = payload as NodeAttributesUpdatedPayload;
        const nodeId = String(typedPayload.key);
        const attrs = typedPayload.attributes;

        if (attrs && "active" in attrs) {
          trackActive(previousNodeActiveStates, "node", nodeId, attrs);
        }

        if (attrs && "isCollapsed" in attrs) {
          trackCollapsed(nodeId, attrs);
        }

        return;
      }
      case "edgeAttributesUpdated": {
        const typedPayload = payload as EdgeAttributesUpdatedPayload;
        const edgeKey = String(typedPayload.key);
        const attrs = typedPayload.attributes;

        if (attrs && "active" in attrs) {
          trackActive(previousEdgeActiveStates, "edge", edgeKey, attrs);
        }

        return;
      }
      case "eachNodeAttributesUpdated": {
        // Only a structural hint (active/isCollapsed) warrants the O(N) scan; pure-paint bulks skip it entirely.
        const typedPayload = payload as EachNodeAttributesUpdatedPayload;
        const hinted = typedPayload.hints?.attributes;
        const touchesActive = !hinted || hinted.includes("active");
        const touchesCollapsed = !hinted || hinted.includes("isCollapsed");
        if (!touchesActive && !touchesCollapsed) {
          return;
        }

        brain.graph.forEachNode((nodeId, attrs) => {
          const key = String(nodeId);
          if (touchesActive) trackActive(previousNodeActiveStates, "node", key, attrs);
          if (touchesCollapsed) trackCollapsed(key, attrs);
        });

        return;
      }
      case "eachEdgeAttributesUpdated": {
        // Only `active` is structural for edges; any other hint set skips the scan.
        const typedPayload = payload as EachEdgeAttributesUpdatedPayload;
        const hinted = typedPayload.hints?.attributes;
        const touchesActive = !hinted || hinted.includes("active");
        if (!touchesActive) {
          return;
        }

        brain.graph.forEachEdge((edgeKey, attrs) => {
          trackActive(previousEdgeActiveStates, "edge", String(edgeKey), attrs);
        });

        return;
      }
    }
  };

  const getDemand = (event: GraphEventKey) => {
    const directDemand = directEventCounts.get(event) ?? 0;
    const structuralDemand =
      structuralSubscriberCount > 0 && STRUCTURAL_DEPENDENCY_SET.has(event)
        ? 1
        : 0;

    return directDemand + structuralDemand;
  };

  const attachEventListener = (event: GraphEventKey) => {
    if (attachedListeners.has(event) || getDemand(event) === 0) {
      return;
    }

    const listener = ((payload: unknown) => {
      dispatchDirectEvent(event, payload);

      if (STRUCTURAL_DEPENDENCY_SET.has(event)) {
        dispatchStructuralEvent(event as StructuralDependencyKey, payload);
      }
    }) as GraphEventHandler<
      BrainNodeAttributes,
      BrainLinkAttributes,
      GraphEventKey
    >;

    brain.on(event, listener);
    attachedListeners.set(event, listener);
  };

  const detachEventListener = (event: GraphEventKey) => {
    if (getDemand(event) > 0) {
      return;
    }

    const listener = attachedListeners.get(event);
    if (!listener) {
      return;
    }

    brain.off(event, listener);
    attachedListeners.delete(event);
  };

  return {
    subscribe(spec) {
      const subscriber: GraphEventSubscriber = {
        ...spec,
        id: Symbol("graph-event-subscriber"),
      };

      subscribers.set(subscriber.id, subscriber);

      for (const event of subscriber.directEvents) {
        directEventCounts.set(event, (directEventCounts.get(event) ?? 0) + 1);
      }

      if (subscriber.wantsStructural) {
        const hadStructuralSubscribers = structuralSubscriberCount > 0;
        structuralSubscriberCount += 1;
        if (!hadStructuralSubscribers) {
          seedStructuralState();
        }
      }

      for (const event of DIRECT_EVENT_KEYS) {
        attachEventListener(event);
      }

      return () => {
        const existingSubscriber = subscribers.get(subscriber.id);
        if (!existingSubscriber) {
          return;
        }

        subscribers.delete(subscriber.id);

        for (const event of existingSubscriber.directEvents) {
          const nextCount = (directEventCounts.get(event) ?? 0) - 1;
          directEventCounts.set(event, Math.max(nextCount, 0));
        }

        if (existingSubscriber.wantsStructural) {
          structuralSubscriberCount = Math.max(structuralSubscriberCount - 1, 0);
          if (structuralSubscriberCount === 0) {
            resetStructuralState();
          }
        }

        for (const event of DIRECT_EVENT_KEYS) {
          detachEventListener(event);
        }
      };
    },
  };
};
