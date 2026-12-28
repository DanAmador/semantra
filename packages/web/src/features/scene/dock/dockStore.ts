import type { DockviewApi, DockviewGroupPanelApi, DockviewIDisposable, IDockviewPanel } from "dockview-react";
import { create } from "zustand";

import { useLayoutStore } from "./layoutStore";
import { SCENE_PANEL_ID, type PanelId } from "./panelIds";
import type { PanelDefinition } from "./panelRegistry";

import { clearTimeout, setTimeout } from "@/shared/lib/timers";

interface DockState {
  api: DockviewApi | null;
  /** The Panel definitions the mounted layout knows, handed over on ready (so panelCommands imports no Panel). */
  panels: readonly PanelDefinition[];
  openPanelIds: readonly string[];
  visiblePanelIds: readonly string[];
  /** Opens asked for before the layout was ready (a Workbench page parked the Scene first). */
  pending: readonly PanelId[];
  setApi: (api: DockviewApi | null, panels?: readonly PanelDefinition[]) => void;
  syncFromApi: () => void;
  queueOpen: (id: PanelId) => void;
  takePending: () => readonly PanelId[];
}

const NONE: readonly string[] = [];

/**
 * On screen: its tab in front, and not in a folded edge group (the Thin side group). dockview
 * 8.6.1 reports a folded edge group's active Panel as visible.
 */
export const isPanelShowing = (panel: IDockviewPanel): boolean =>
  panel.api.isVisible && !(panel.api.location.type === "edge" && panel.group.api.isCollapsed());

const EDGE_POSITIONS = ["left", "right", "top", "bottom"] as const;

/**
 * Run `watch` on each edge group, which come and go with Layouts: on one as it comes, undone as it
 * goes. Subscribes to nothing itself: the caller runs `follow` whenever the dock changed (watchDock
 * does, from its one Layout-change handler). `stop` undoes every watch.
 */
export const followEdgeGroups = (
  api: DockviewApi,
  watch: (group: DockviewGroupPanelApi) => DockviewIDisposable,
): { follow: () => void; stop: () => void } => {
  const watched = new Map<DockviewGroupPanelApi, DockviewIDisposable>();
  const follow = () => {
    const now = new Set(
      EDGE_POSITIONS.map((position) => api.getEdgeGroup(position)).filter(
        (group): group is DockviewGroupPanelApi => group !== undefined,
      ),
    );
    for (const [group, subscription] of watched) {
      if (now.has(group)) continue;
      subscription.dispose();
      watched.delete(group);
    }
    for (const group of now) {
      if (!watched.has(group)) watched.set(group, watch(group));
    }
  };
  const stop = () => {
    for (const subscription of watched.values()) subscription.dispose();
    watched.clear();
  };
  return { follow, stop };
};

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

export const useDockStore = create<DockState>()((set, get) => ({
  api: null,
  panels: [],
  openPanelIds: NONE,
  visiblePanelIds: NONE,
  pending: [],
  setApi: (api, panels) => {
    set({ api, ...(panels ? { panels } : {}) });
    get().syncFromApi();
  },
  syncFromApi: () => {
    const { api } = get();
    const panels = api ? api.panels.filter((panel) => panel.id !== SCENE_PANEL_ID) : [];
    const open = panels.map((panel) => panel.id);
    const visible = panels.filter(isPanelShowing).map((panel) => panel.id);
    set((state) => ({
      openPanelIds: sameIds(state.openPanelIds, open) ? state.openPanelIds : open,
      visiblePanelIds: sameIds(state.visiblePanelIds, visible) ? state.visiblePanelIds : visible,
    }));
  },
  queueOpen: (id) => set((state) => (state.pending.includes(id) ? state : { pending: [...state.pending, id] })),
  takePending: () => {
    const { pending } = get();
    set({ pending: [] });
    return pending;
  },
}));

let saveTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * The one writer of a Layout's arrangement: the mounted dock into the Layout on screen. A save
 * still waiting is made now instead, so it cannot race this one.
 */
export const saveLayoutNow = (): void => {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const { api } = useDockStore.getState();
  const { current, keep } = useLayoutStore.getState();
  if (api && current) keep(current, api.toJSON());
};

/** Each Layout remembers its arrangement: debounced 300 ms (spec §7). */
export const scheduleSave = (): void => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveLayoutNow, 300);
};

/** A save still waiting when the watch stops (the layout leaving, a crossing to a phone) is made then. */
export const flushSave = (): void => {
  if (saveTimer !== undefined) saveLayoutNow();
};
