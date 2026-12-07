import { createPortal } from "react-dom";

import { useMarqueeRectStore } from "@/features/interaction/handlers/MarqueeSelectHandler";
import { portalContainer } from "@/shared/host/appScope";

/**
 * Screen-space marquee rect for box-selection, in viewport coordinates, drawn via
 * `position: fixed` in a portal to `document.body`. Deliberately not a drei `<Html>`,
 * which anchors to the canvas top-left and would offset the box from the cursor.
 */
export const MarqueeOverlay = () => {
  const rect = useMarqueeRectStore((state) => state.rect);
  if (!rect || typeof document === "undefined") return null;

  return createPortal(
    <div
      style={{
        position: "fixed",
        left: rect.minX,
        top: rect.minY,
        width: rect.maxX - rect.minX,
        height: rect.maxY - rect.minY,
        border: "1px solid rgba(139, 92, 246, 0.9)", // violet-500
        background: "rgba(139, 92, 246, 0.12)",
        borderRadius: 2,
        pointerEvents: "none",
        zIndex: 60, // above panels (z-40) / viewport controls (z-45), below Radix portals
      }}
    />,
    portalContainer() ?? document.body,
  );
};
