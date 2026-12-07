import { useEffect } from "react";

import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";
import { subscribePointerLifecycle } from "@/features/interaction/utils";

export const useInteractionPointerLifecycle = () => {
  const dispatchIntent = useInteractionHubStore((state) => state.dispatchIntent);

  useEffect(() => {
    return subscribePointerLifecycle((event) => {
      if (
        event.type === "pointercancel" ||
        event.type === "visibilitychange" ||
        event.type === "blur" ||
        (event.type === "pointerup" && event.event.pointerType !== "mouse")
      ) {
        dispatchIntent({
          type: "hoverEnd",
          target: {
            type: "canvas",
            id: null,
          },
        });
      }
    });
  }, [dispatchIntent]);
};
