import { useEffect, useRef } from "react";
import { useShallow } from "zustand/react/shallow";

import type {
  GraphEventsHandlers,
} from "./graphEventDispatcher";
import {
  getGraphEventSubscriptionKey,
  getGraphEventSubscriptionSpec,
  subscribeGraphEvents,
} from "./graphEventDispatcher";

import { useGraphStore } from "@/entities/brain/store/graphStore";

export type {
  EdgeAddedPayload,
  EdgeAttributesUpdatedPayload,
  EdgeDroppedPayload,
  GraphEventsHandlers,
  NodeAddedPayload,
  NodeAttributesUpdatedPayload,
  NodeDroppedPayload,
  StructuralChangePayload,
} from "./graphEventDispatcher";

// Surgical graphology event subscriptions; only subscribes to events with a provided handler.
export function useGraphEvents(handlers: GraphEventsHandlers) {
  const { brain } = useGraphStore(
    useShallow((state) => ({
      brain: state.brain,
    }))
  );

  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const subscriptionKey = getGraphEventSubscriptionKey(handlers);

  useEffect(() => {
    const spec = getGraphEventSubscriptionSpec(handlersRef.current);
    return subscribeGraphEvents(brain, {
      ...spec,
      getHandlers: () => handlersRef.current,
    });
  }, [brain, subscriptionKey]);
}
