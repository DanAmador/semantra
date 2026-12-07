import { useEffect, useRef } from "react";

import { useSimulationConfigStore } from "@/shared/store";

/** Re-posts constraints on drag-constraint-revision change; subscribes outside React's
 *  render cycle so 60fps pointer-moves don't force GraphScene to reconcile. */
export const useDragConstraintPosting = (postConstraints: () => void): void => {
  const postConstraintsRef = useRef(postConstraints);
  postConstraintsRef.current = postConstraints;

  useEffect(() => {
    return useSimulationConfigStore.subscribe((state, prevState) => {
      if (state.dragConstraintRevision !== prevState.dragConstraintRevision) {
        postConstraintsRef.current();
      }
    });
  }, []);
};
