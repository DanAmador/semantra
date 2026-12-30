import type { AddPanelOptions, DockviewApi, IDockviewPanel } from "dockview-react";

import { isPanelShowing, useDockStore } from "./dockStore";
import { SCENE_PANEL_ID, THIN_EDGE, THIN_GROUP_ID, refusesDevOnlyPanel, type PanelId } from "./panelIds";
import type { PanelDefinition } from "./panelRegistry";
import { usePhoneSheetStore } from "./phone/phoneSheetStore";
import { fitThinSide, MIN_SCENE_PX, MIN_SIDE_PX } from "./thinSide";

import { useDevModeStore } from "@/shared/config/devMode";
import { getHost } from "@/shared/host/currentHost";

/**
 * The size a Panel opens at beside the Scene, by side (spec §6; the Timeline under it, scene-ux R10).
 * Below: 196 px, so the Timeline's row of tiles stays whole under a classic scrollbar. Less the
 * 35 px tab bar and the 41 px header, its scroller is 120 px; a 15 px scrollbar leaves 105, and a
 * tile needs 100 (92 px and 8 px of padding above it). At 184 the scroller would be 108 and clip it.
 */
const OPEN_SIZE = {
  left: { initialWidth: 340 },
  right: { initialWidth: 368 },
  below: { initialHeight: 196 },
} as const;

// ---- docked ----

/**
 * A Panel in the Thin side group is told by where it is, never guessed; opening it unfolds the group
 * on it, at no more than half the layout.
 */
const revealIfFolded = (api: DockviewApi, panel: IDockviewPanel): void => {
  if (panel.api.location.type !== "edge" || !panel.group.api.isCollapsed()) return;
  fitThinSide(api);
  panel.group.api.expand();
};

const inThinLayout = (api: DockviewApi): boolean => api.getEdgeGroup(THIN_EDGE)?.id === THIN_GROUP_ID;

/** A new column opens only while the Scene keeps this share of the layout (never under MIN_SCENE_PX): 720 px of 1440. */
const SCENE_KEEPS = 1 / 2;

/**
 * Where a new Panel docks (ticket 131: one column per side, and the Scene keeps half of the layout). A
 * side with a column already takes the Panel as a tab in it. A first column on a side takes what it asks
 * for, or what the Scene can spare down to half the layout, and never under MIN_SIDE_PX: without that
 * room the Panel stacks as a tab, rather than squeeze a neighbour. With no column to join (a tiny window), it gets one of MIN_SIDE_PX.
 * ponytail: the column joined is the last open Panel's on the same side by the registry, even one the
 * person dragged across the Scene; a tab target on either side is as good, so no geometry is read.
 */
const placement = (
  api: DockviewApi,
  panels: readonly PanelDefinition[],
  side: PanelDefinition["side"],
): Pick<AddPanelOptions, "position" | "initialWidth" | "initialHeight"> => {
  const beside = { referencePanel: SCENE_PANEL_ID, direction: side };
  if (side === "below") return { position: beside, ...OPEN_SIZE.below };
  const scene = api.getPanel(SCENE_PANEL_ID);
  if (!scene) return { position: beside, ...OPEN_SIZE[side] };
  const docked = api.panels.filter((panel) => panel.id !== SCENE_PANEL_ID && panel.group.api.location.type === "grid");
  const sameSide = docked.filter((panel) => panels.find((p) => p.id === panel.id)?.side === side).at(-1);
  if (sameSide) return { position: { referenceGroup: sameSide.group.id } };
  const spare = scene.group.width - Math.max(MIN_SCENE_PX, Math.floor(api.width * SCENE_KEEPS));
  if (spare >= MIN_SIDE_PX) return { position: beside, initialWidth: Math.min(OPEN_SIZE[side].initialWidth, spare) };
  const target = docked.at(-1);
  return target ? { position: { referenceGroup: target.group.id } } : { position: beside, initialWidth: MIN_SIDE_PX };
};

const openDocked = (id: PanelId, unfold: boolean): void => {
  const { api, panels, queueOpen } = useDockStore.getState();
  if (!api) {
    queueOpen(id);
    return;
  }
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    if (unfold) revealIfFolded(api, existing);
    return;
  }
  const definition = panels.find((panel) => panel.id === id);
  if (!definition) return;
  const added = api.addPanel({
    id,
    component: id,
    title: definition.label,
    renderer: "onlyWhenVisible",
    ...(inThinLayout(api)
      ? { position: { referenceGroup: THIN_GROUP_ID } }
      : placement(api, panels, definition.side)),
  });
  if (unfold) revealIfFolded(api, added);
};

const closeDocked = (id: PanelId): void => {
  useDockStore.getState().api?.getPanel(id)?.api.close();
};

// ---- the phone sheet (spec §10) ----

/** The phone sheet is a third route, checked first: while it is mounted, every open and close is its. */
const phoneSheet = () => {
  const sheet = usePhoneSheetStore.getState();
  return sheet.mounted ? sheet : null;
};

// ---- the seam ----

/**
 * Put a Panel on screen: open, its tab in front, its group expanded. `unfold: false` is for an open
 * the user did not ask for (the Timeline's automatic one, R11): a folded Thin side group stays
 * folded, so a narrow Scene is not squeezed. A dev-only Panel opens only with Developer tools on
 * (spec R28): with them off the open is refused here, for every route (F5).
 */
export const openPanel = (id: PanelId, { unfold = true }: { unfold?: boolean } = {}): void => {
  if (refusesDevOnlyPanel(id, useDevModeStore.getState().devMode)) return;
  const sheet = phoneSheet();
  if (sheet) sheet.open(id);
  else openDocked(id, unfold);
};

export const closePanelById = (id: PanelId): void => {
  const sheet = phoneSheet();
  if (sheet) sheet.close(id);
  else closeDocked(id);
};

/** Is it on screen right now (not just open behind another tab, in a folded side group, or in a hidden phone sheet)? */
export const isPanelVisibleNow = (id: PanelId): boolean => {
  const sheet = phoneSheet();
  if (sheet) return sheet.shown && sheet.active === id;
  const panel = useDockStore.getState().api?.getPanel(id);
  return panel ? isPanelShowing(panel) : false;
};

/** Is the phone sheet up over the Scene? Never on a desktop, where Panels sit beside the Scene. */
export const isPanelSheetUp = (): boolean => phoneSheet()?.shown ?? false;

/**
 * Get the Panels out of the way of the Scene: on a phone the sheet lowers, keeping its tabs. No
 * effect when docked, where a Panel lies beside the Scene and vanishing would wreck the Layout (R12).
 */
export const lowerPanels = (): void => {
  const sheet = phoneSheet();
  if (sheet?.shown) sheet.hide();
};

/** Under this layout width an open side Panel covers the graph in a host's pane (plugin.css has the same number). */
const COVERS_BELOW_PX = 2 * MIN_SIDE_PX;

/** In a host's narrow pane, fold the Panel that covers the graph; false when none does. */
export const backToGraph = (): boolean => {
  if (getHost().preferredLayout !== "thin") return false;
  const { api } = useDockStore.getState();
  const side = api?.getEdgeGroup(THIN_EDGE);
  if (!api || !side || side.id !== THIN_GROUP_ID || side.isCollapsed()) return false;
  if (api.width + side.width >= COVERS_BELOW_PX) return false;
  side.collapse();
  return true;
};

/** On screen: close it; else put it on screen. The strip's Datasets and Timeline buttons, and their rows in the toolbar's overflow. */
export const togglePanel = (id: PanelId): void => (isPanelVisibleNow(id) ? closePanelById(id) : openPanel(id));

/** Is it open (in the Layout, maybe behind another tab)? Non-reactive; the drawer bridge reads it. */
export const isPanelOpenNow = (id: PanelId): boolean => {
  const sheet = phoneSheet();
  if (sheet) return sheet.tabs.includes(id);
  return useDockStore.getState().openPanelIds.includes(id);
};

/**
 * Every open Panel's id, reactive, whichever route holds them. The one open-state hook: `usePanelOpen`
 * and `usePanelsMenu` are built on it (pre-flight P4). On a phone, the sheet's tabs (a hidden sheet's too).
 */
export const useOpenPanelIds = (): readonly string[] => {
  const phoneMounted = usePhoneSheetStore((state) => state.mounted);
  const phoneTabs = usePhoneSheetStore((state) => state.tabs);
  const docked = useDockStore((state) => state.openPanelIds);
  return phoneMounted ? phoneTabs : docked;
};

export const usePanelOpen = (id: PanelId): boolean => useOpenPanelIds().includes(id);

export const usePanelVisible = (id: PanelId): boolean => {
  const phoneMounted = usePhoneSheetStore((state) => state.mounted);
  const phoneShown = usePhoneSheetStore((state) => state.shown);
  const phoneActive = usePhoneSheetStore((state) => state.active);
  const docked = useDockStore((state) => state.visiblePanelIds.includes(id));
  if (phoneMounted) return phoneShown && phoneActive === id;
  return docked;
};
