import { useEffect } from "react";

import { useCoalescedCallback } from "@/shared/lib/useCoalescedCallback";
import { useProjectionFocusStore } from "@/shared/store/projectionFocusStore";

/** Re-applies forces on projection-focus (selection dim/hide) changes; subscribes
 *  outside React's render cycle and coalesces bursts into one call per frame. */
export const useProjectionFocusForcePosting = (applyForces: () => void): void => {
  const coalescedApplyForces = useCoalescedCallback(applyForces);

  useEffect(() => {
    return useProjectionFocusStore.subscribe(() => {
      coalescedApplyForces();
    });
  }, [coalescedApplyForces]);
};
