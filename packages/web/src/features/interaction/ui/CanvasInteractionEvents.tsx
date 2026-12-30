import { useThree } from "@react-three/fiber";
import { useEffect } from "react";

import { useKeyboardAdapter } from "@/features/interaction/adapters/useKeyboardAdapter";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";

export const EventHandlers = () => {
  const gl = useThree((state) => state.gl);
  const dispatch = useInteractionHubStore((state) => state.dispatch);

  // Dispatches the engine-intent scene shortcuts (Escape, Space).
  useKeyboardAdapter();

  useEffect(() => {
    const clearHover = (event: PointerEvent) => {
      dispatch(event, {
        type: "hoverEnd",
        target: {
          type: "node",
          id: null,
        },
      });
    };

    const element = gl.domElement;
    element.tabIndex = 0;
    element.dataset.sceneCanvas = "true";
    element.style.outline = "none";
    const focusCanvas = () => element.focus({ preventScroll: true });
    element.addEventListener("pointerdown", focusCanvas);
    element.addEventListener("pointerleave", clearHover);
    element.addEventListener("pointerout", clearHover);

    return () => {
      element.removeEventListener("pointerdown", focusCanvas);
      element.removeEventListener("pointerleave", clearHover);
      element.removeEventListener("pointerout", clearHover);
    };
  }, [dispatch, gl]);

  return null; // Effects only, no UI
};
