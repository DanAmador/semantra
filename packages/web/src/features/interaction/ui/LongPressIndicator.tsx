import { useMemo } from "react";
import { createPortal } from "react-dom";

import { useGestureStore } from "@/features/interaction/gesture/gestureStore";
import { portalContainer } from "@/shared/host/appScope";

const INDICATOR_SIZE = 36;
const INDICATOR_INNER_SIZE = 26;

/**
 * Long-press progress ring at the touch point, in viewport coordinates, drawn via
 * `position: fixed` in a portal to `document.body`. Deliberately not a drei `<Html>`
 * (same offset-from-finger bug class as the marquee overlay).
 */
export const LongPressIndicator = () => {
  const longPressIndicators = useGestureStore(
    (state) => state.longPressIndicators
  );
  const indicators = useMemo(
    () => Object.values(longPressIndicators),
    [longPressIndicators]
  );

  if (indicators.length === 0 || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <>
      {indicators.map((indicator) => {
        const progress = Math.max(0, Math.min(1, indicator.progress));
        const angle = Math.round(progress * 360);

        return progress < 0.15 ? null : (
          <div
            key={indicator.pointerId}
            style={{
              position: "fixed",
              left: indicator.position.x,
              top: indicator.position.y,
              transform: "translate3d(-50%,-50%,0)",
              pointerEvents: "none",
              zIndex: 60,
            }}
          >
            <div
              style={{
                width: INDICATOR_SIZE,
                height: INDICATOR_SIZE,
                borderRadius: "50%",
                background: `conic-gradient(#38bdf8 ${angle}deg, rgba(56, 189, 248, 0.2) 0deg)`,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <div
                style={{
                  width: INDICATOR_INNER_SIZE,
                  height: INDICATOR_INNER_SIZE,
                  borderRadius: "50%",
                  background: "rgba(15, 23, 42, 0.7)",
                  border: "1px solid rgba(148, 163, 184, 0.35)",
                }}
              />
            </div>
          </div>
        );
      })}
    </>,
    portalContainer() ?? document.body,
  );
};
