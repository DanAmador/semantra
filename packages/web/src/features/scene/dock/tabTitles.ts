import type { DockviewApi } from "dockview-react";
import { Activity, Atom, Clock, Database, Library, ListTree, MessageCircle, PanelTop, ScanSearch, Sprout, type LucideIcon } from "lucide-react";

import type { PanelId } from "./panelIds";

/**
 * A Panel whose full name will not fit as a tab in a group at the 240 px minimum (scene-ux 097: a
 * stack of Datasets and the Connector library cut it to "Connector librar") shows this whole word
 * as its tab instead. The Panels menu and the Panel's own heading keep the full name.
 * ponytail: one word is set by hand per Panel; a name that is long and stacks gets an entry here.
 */
export const TAB_TITLES: Partial<Record<PanelId, string>> = {
  "connector-library": "Library",
  "hierarchy-explorer": "Queries",
  "graph-changes": "Changes",
};

/** A Panel's tab icon, for a group too narrow for its words (scene-ux 237); a Panel not listed (a private pack's) gets the generic one. */
export const TAB_ICONS: Partial<Record<PanelId, LucideIcon>> = {
  ask: MessageCircle,
  "node-details": ScanSearch,
  timeline: Clock,
  datasets: Database,
  "connector-library": Library,
  physics: Atom,
  "hierarchy-explorer": ListTree,
  "graph-changes": Activity,
  seed: Sprout,
};
export const tabIcon = (id: string): LucideIcon => TAB_ICONS[id as PanelId] ?? PanelTop;

/** Width a tab's icon, text (at 13 px), padding, and close mark take when all tabs show words. */
const tabPx = (title: string): number => title.length * 7 + 54;
/**
 * Real width of the group header's right actions bar (`GroupActions.tsx`):
 * two 32 px buttons (`w-8`), 2 px gap (`gap-0.5`), and 8 px horizontal padding (`px-1`).
 */
export const GROUP_ACTIONS_PX = 32 * 2 + 2 + 8;

/**
 * Whether every tab of a group can show its whole word in `groupWidth`. When false, the front tab
 * still shows its icon and word while the other tabs drop to icons only (ui-audit/328).
 */
export const tabsFit = (groupWidth: number, titles: readonly string[]): boolean =>
  titles.reduce((sum, title) => sum + tabPx(title), 0) <= groupWidth - GROUP_ACTIONS_PX;

/** Give every Panel its short tab title, including one a kept Layout saved with the long name. */
export const holdTabTitles = (api: DockviewApi): void => {
  for (const panel of api.panels) {
    const title = TAB_TITLES[panel.id as PanelId];
    if (title && panel.title !== title) panel.api.setTitle(title);
  }
};

/** Hold the short titles from now on; returns how to stop. */
export const watchTabTitles = (api: DockviewApi): (() => void) => {
  holdTabTitles(api);
  const subscriptions = [api.onDidAddPanel(() => holdTabTitles(api)), api.onDidLayoutChange(() => holdTabTitles(api))];
  return () => {
    for (const subscription of subscriptions) subscription.dispose();
  };
};
