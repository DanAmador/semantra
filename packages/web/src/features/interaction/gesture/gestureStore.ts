import type { Vector2Like } from "three";
import { create } from "zustand";

export interface LongPressIndicatorState {
  pointerId: number;
  progress: number;
  position: Vector2Like ;
  timestamp: number;
  source: "mouse" | "touch" | "pen";
};

interface GestureStoreState {
  longPressIndicators: Record<number, LongPressIndicatorState>;
  setLongPressIndicator: (
    pointerId: number,
    indicator: Omit<LongPressIndicatorState, "pointerId">
  ) => void;
  clearLongPressIndicator: (pointerId: number) => void;
  clearAllLongPressIndicators: () => void;
}

export const useGestureStore = create<GestureStoreState>((set) => ({
  longPressIndicators: {},
  setLongPressIndicator: (pointerId, indicator) =>
    set((state) => ({
      longPressIndicators: {
        ...state.longPressIndicators,
        [pointerId]: { pointerId, ...indicator },
      },
    })),
  clearLongPressIndicator: (pointerId) =>
    set((state) => {
      const next = { ...state.longPressIndicators };
      delete next[pointerId];
      return { longPressIndicators: next };
    }),
  clearAllLongPressIndicators: () => set({ longPressIndicators: {} }),
}));
