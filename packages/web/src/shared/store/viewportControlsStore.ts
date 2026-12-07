import { create } from "zustand";

/** Direction of edges highlighted when hovering a node: both, only outgoing, or only incoming. */
export type HoverHighlightDirection = "both" | "out" | "in";

/** Serializable slice of viewport control settings that should travel with the workspace document. */
export interface ViewportControlsSettings {
  hoverHighlightDirection: HoverHighlightDirection;
  /**
   * Power/streamline dial: a presentation gate for the command palette's suggestion list,
   * post-ranking only, never a second suggestion pipeline. Default `false` (streamline).
   */
  power: boolean;
}

export interface ViewportControlsState extends ViewportControlsSettings {
  setHoverHighlightDirection: (direction: HoverHighlightDirection) => void;
  /** Flip the power/streamline dial. */
  setPower: (power: boolean) => void;
  serialize: () => ViewportControlsSettings;
  hydrate: (settings?: ViewportControlsSettings | null) => void;
}

const DEFAULT_SETTINGS: ViewportControlsSettings = {
  hoverHighlightDirection: "both",
  power: false,
};

export const useViewportControlsStore = create<ViewportControlsState>(
  (set, get) => ({
    ...DEFAULT_SETTINGS,

    setHoverHighlightDirection: (hoverHighlightDirection) =>
      set({ hoverHighlightDirection }),

    setPower: (power) => set({ power }),

    serialize: () => ({
      hoverHighlightDirection: get().hoverHighlightDirection,
      power: get().power,
    }),

    hydrate: (settings) =>
      set({
        // The View menu row is cut (quiet-scene/165): "both" always, a saved "out"/"in" is ignored.
        hoverHighlightDirection: DEFAULT_SETTINGS.hoverHighlightDirection,
        power: settings?.power ?? DEFAULT_SETTINGS.power,
      }),
  })
);
