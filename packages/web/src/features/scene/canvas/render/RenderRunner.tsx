import { useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";

import { renderQueue } from "./renderQueue";

import { cancelAnimationFrame, requestAnimationFrame } from "@/shared/lib/timers";

export const RenderRunner = () => {
  const invalidate = useThree((state) => state.invalidate);
  const lastStateRef = useRef(renderQueue.getState());

  useEffect(() => {
    let oneShotRafId: number | null = null;
    let continuousRafId: number | null = null;
    let lastRenderTime = 0;

    const tickContinuous = (now: number) => {
      // Cap at ~60fps (16ms interval)
      if (now - lastRenderTime >= 16) {
        invalidate();
        lastRenderTime = now;
      }
      continuousRafId = requestAnimationFrame(tickContinuous);
    };

    const handleUpdate = () => {
      const state = renderQueue.getState();
      const lastState = lastStateRef.current;
      lastStateRef.current = state;

      if (state.frameRequestCounter !== lastState.frameRequestCounter) {
        if (oneShotRafId === null) {
          oneShotRafId = requestAnimationFrame(() => {
            invalidate();
            oneShotRafId = null;
          });
        }
      }

      if (state.continuousTotal > 0 && lastState.continuousTotal === 0) {
        if (continuousRafId === null) {
          lastRenderTime = performance.now();
          continuousRafId = requestAnimationFrame(tickContinuous);
        }
      } else if (state.continuousTotal === 0 && lastState.continuousTotal > 0) {
        if (continuousRafId !== null) {
          cancelAnimationFrame(continuousRafId);
          continuousRafId = null;
        }
      }
    };

    const unsubscribe = renderQueue.subscribe(handleUpdate);
    handleUpdate();

    return () => {
      unsubscribe();
      if (oneShotRafId !== null) cancelAnimationFrame(oneShotRafId);
      if (continuousRafId !== null) cancelAnimationFrame(continuousRafId);
    };
  }, [invalidate]);

  return null;
};
