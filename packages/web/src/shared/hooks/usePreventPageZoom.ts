import { useEffect } from "react";

import { inAppScope } from "@/shared/host/appScope";

/**
 * Keeps the page itself from zooming while the Scene is up (iOS Safari). The canvas takes
 * pinches for the camera (`touch-action: none`), but a pinch that lands on the chrome around it
 * zoomed the whole page, and Safari ignores `user-scalable=no`, so the Scene stayed magnified
 * and off its edges until the person pinched it back. Safari's own `gesture*` events are the
 * one handle on that pinch; other browsers never send them. Double-tap zoom is `touch-action:
 * manipulation` on the page, and the zoom on focusing a field is 16px fields on touch screens
 * (both `index.css`). The system's own Zoom (Accessibility settings) still magnifies the screen.
 */
export const usePreventPageZoom = (): void => {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const prevent = inAppScope((event: Event) => event.preventDefault());
    const types = ["gesturestart", "gesturechange", "gestureend"] as const;
    for (const type of types) document.addEventListener(type, prevent, { passive: false });
    return () => {
      for (const type of types) document.removeEventListener(type, prevent);
    };
  }, []);
};
