import { useThree } from "@react-three/fiber";
import { useEffect } from "react";

import { useKeyboardAdapter } from "@/features/interaction/adapters/useKeyboardAdapter";
import { useInteractionHubStore } from "@/features/interaction/state/interactionHubStore";

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta"]);

/**
 * Focuses the canvas on a press, so the scene's keys work, without the keyboard ring: browsers count focus from
 * script as `:focus-visible`. The mark holds the ring back (`Viewport.tsx`) until a key is used or focus moves on.
 */
export const focusCanvasOnPress = (element: HTMLCanvasElement): (() => void) => {
  const unmark = () => delete element.dataset.pointerFocus;
  const onPress = () => {
    element.dataset.pointerFocus = "true";
    element.focus({ preventScroll: true });
  };
  const onKey = (event: KeyboardEvent) => {
    if (!MODIFIER_KEYS.has(event.key)) unmark();
  };
  const onBlur = () => {
    // Switching windows also blurs, but the canvas keeps its place and gets the focus back.
    if (element.ownerDocument.activeElement !== element) unmark();
  };
  element.addEventListener("pointerdown", onPress);
  element.addEventListener("keydown", onKey);
  element.addEventListener("blur", onBlur);
  return () => {
    element.removeEventListener("pointerdown", onPress);
    element.removeEventListener("keydown", onKey);
    element.removeEventListener("blur", onBlur);
    unmark();
  };
};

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
    const stopFocusing = focusCanvasOnPress(element);
    element.addEventListener("pointerleave", clearHover);
    element.addEventListener("pointerout", clearHover);

    return () => {
      stopFocusing();
      element.removeEventListener("pointerleave", clearHover);
      element.removeEventListener("pointerout", clearHover);
    };
  }, [dispatch, gl]);

  return null; // Effects only, no UI
};
