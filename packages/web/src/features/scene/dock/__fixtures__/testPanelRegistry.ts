import { createElement } from "react";

import { DEV_ONLY_PANEL_IDS, PANEL_ORDER, type PanelId } from "../panelIds";
import type { PanelDefinition } from "../panelRegistry";

const LEFT: ReadonlySet<string> = new Set(["hierarchy-explorer", "datasets", "connector-library"]);

/**
 * A stand-in for `@/features/scene/dock/panelRegistry` with light Panels, for a test that mounts
 * the dock without every real Panel: `vi.mock("@/features/scene/dock/panelRegistry", async () =>
 * (await import("@/features/scene/dock/__fixtures__/testPanelRegistry")).testPanelRegistry([...]))`. Each Panel renders
 * its label (and `suffix`); the two Datasets faces are always listed, as the real registry lists
 * them (stubs too, unless the real `DRAWER_PANELS` are handed in); Graph Changes and Seed are dev-only (derived from `DEV_ONLY_PANEL_IDS`, as the real registry's flags are pinned to it); the order and
 * the sides are the real registry's.
 */
export const testPanelRegistry = (
  panels: readonly (readonly [PanelId, string])[],
  suffix = "",
  drawerPanels?: readonly PanelDefinition[],
) => {
  const panel = (id: PanelId, label: string): PanelDefinition => ({
    id,
    label,
    ...(DEV_ONLY_PANEL_IDS.has(id) ? { devOnly: true } : {}),
    side: LEFT.has(id) ? "left" : id === "timeline" ? "below" : "right",
    Component: () => createElement("p", null, `${label}${suffix}`),
  });
  const panelDefinitions = panels.map(([id, label]) => panel(id, label));
  const DRAWER_PANELS = drawerPanels
    ? [...drawerPanels]
    : [panel("datasets", "Datasets"), panel("connector-library", "Connector library")];
  const rank = (id: PanelId) => (PANEL_ORDER.indexOf(id) === -1 ? PANEL_ORDER.length : PANEL_ORDER.indexOf(id));
  const listPanels = () => [...panelDefinitions, ...DRAWER_PANELS].sort((a, b) => rank(a.id) - rank(b.id));
  const isPanelOffered = (definition: PanelDefinition, devMode: boolean) => !definition.devOnly || devMode;
  return {
    DRAWER_PANELS,
    panelDefinitions,
    listPanels,
    panelById: (id: string) => listPanels().find((definition) => definition.id === id),
    isPanelOffered,
    offeredPanelIds: (devMode: boolean) =>
      new Set(listPanels().filter((definition) => isPanelOffered(definition, devMode)).map((definition) => definition.id)),
    registerPanel: () => () => {},
  };
};
