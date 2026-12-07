import { useThree } from "@react-three/fiber";
import { useEffect } from "react";

/**
 * Suppresses the native browser context menu (mount inside the Canvas tree). Not gated
 * on event.button since "contextmenu" carries no pointerType, which also covers Android
 * long-press; iOS Safari is instead blocked via the -webkit-touch-callout CSS rule.
 */
export const usePreventNativeContextMenu = () => {
  const gl = useThree((state) => state.gl);

  useEffect(() => {
    const el = gl.domElement;
    if (!el) return;

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    };

    // Capture phase to catch it early.
    el.addEventListener("contextmenu", onContextMenu, true);

    return () => {
      el.removeEventListener("contextmenu", onContextMenu, true);
    };
  }, [gl.domElement]);
};

