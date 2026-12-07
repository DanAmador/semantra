import type { ComponentType } from "react";

import { PANEL_ORDER, type PanelId } from "./panelIds";

import { DATASETS_COPY } from "@/features/datasets/drawer/datasetsCopy";
import { DatasetsPanel } from "@/features/datasets/drawer/DatasetsPanel";
import { ConnectorLibraryPanel } from "@/features/datasets/library/ConnectorLibraryPanel";
import { DebugPanel } from "@/features/scene/panels/modules/Debug";
import { GraphChangesPanel } from "@/features/scene/panels/modules/GraphChanges";
import { HierarchyExplorerPanel } from "@/features/scene/panels/modules/HierarchyExplorer";
import { NodeDetailsPanel } from "@/features/scene/panels/modules/NodeDetails";
import { PhysicsPanel } from "@/features/scene/panels/modules/Physics";
import { TimelinePanel } from "@/features/scene/sequence/TimelinePanel";

export type { PanelId };

/** Where a Panel opens beside the Scene when the Layout does not place it: a side, or under it (the Timeline, scene-ux R10). */
export type PanelSide = "left" | "right" | "below";

/** One Panel (spec §4): a plain component any shell can render. */
export interface PanelDefinition {
  id: PanelId;
  label: string;
  description?: string;
  /** Offered only with Developer tools on (spec R28); `DEV_ONLY_PANEL_IDS` is pinned to these flags. */
  devOnly?: boolean;
  side: PanelSide;
  Component: ComponentType<{ panelId?: string }>;
}

/** The Datasets drawer's two faces as Panels (spec R13). */
export const DRAWER_PANELS: PanelDefinition[] = [
  { id: "datasets", label: DATASETS_COPY.heading, side: "left", Component: DatasetsPanel },
  { id: "connector-library", label: "Connector library", side: "left", Component: ConnectorLibraryPanel },
];

/** The built-in Panels (spec §4). A private pack's join them through `registerPanel`. */
export const panelDefinitions: PanelDefinition[] = [
  {
    id: "physics",
    label: "Physics",
    description: "Configure force simulation parameters",
    side: "right",
    Component: PhysicsPanel,
  },
  {
    id: "seed",
    label: "Seed",
    description: "Seed and nuke graph data",
    devOnly: true,
    side: "right",
    Component: DebugPanel,
  },
  {
    id: "graph-changes",
    label: "Graph Changes",
    description: "Monitor latest graph attribute changes",
    devOnly: true,
    side: "right",
    Component: GraphChangesPanel,
  },
  {
    id: "node-details",
    label: "Inspector",
    description: "What the selected node is, where it came from, and what it links to",
    side: "right",
    Component: NodeDetailsPanel,
  },
  {
    // Everyone's Panel; opened from View (ticket 131: Explore ships as the Scene alone).
    id: "hierarchy-explorer",
    label: "Scene Queries",
    description: "Every query in the Scene: turn one off, see what it found, or remove it",
    side: "left",
    Component: HierarchyExplorerPanel,
  },
  {
    id: "timeline",
    label: "Timeline",
    description: "Every step of the Timeline, to replay the Scene step by step",
    side: "below",
    Component: TimelinePanel,
  },
];

/** The Panels added by `registerPanel`, in registration order. */
const registeredPanels: PanelDefinition[] = [];

const isBuiltIn = (id: PanelId): boolean =>
  [...panelDefinitions, ...DRAWER_PANELS].some((panel) => panel.id === id);

/**
 * Add a Panel that is not one of the built-in ones: a private Connector's (#192, spec R23), which its
 * pack registers when the build includes it. Registered at boot, before anything reads the list: the
 * list has no subscribers, so a Panel registered under a mounted Scene shows only at the next render.
 *
 * Registering a Panel that is registered already puts the new definition in its place, once, as
 * registering a private Connector again does. Returns how to take the Panel back, which only a test
 * needs: whichever registration's is called, the Panel is gone. A built-in Panel's id cannot be registered.
 */
export const registerPanel = (definition: PanelDefinition): (() => void) => {
  if (isBuiltIn(definition.id)) {
    throw new Error(`Panel "${definition.id}" is built in: only a panel that is not can be registered.`);
  }
  const at = registeredPanels.findIndex((panel) => panel.id === definition.id);
  if (at !== -1) registeredPanels[at] = definition;
  else registeredPanels.push(definition);
  return () => {
    const index = registeredPanels.findIndex((panel) => panel.id === definition.id);
    if (index !== -1) registeredPanels.splice(index, 1);
  };
};

const rank = (id: PanelId): number => {
  const at = PANEL_ORDER.indexOf(id);
  return at === -1 ? PANEL_ORDER.length : at;
};

/** Every Panel, built-in and registered, in the menu's order. Read at call time: a pack registers at boot. */
export const listPanels = (): PanelDefinition[] =>
  [...panelDefinitions, ...registeredPanels, ...DRAWER_PANELS]
    .map((panel, index) => ({ panel, index }))
    .sort((a, b) => rank(a.panel.id) - rank(b.panel.id) || a.index - b.index)
    .map(({ panel }) => panel);

export const panelById = (id: string): PanelDefinition | undefined => listPanels().find((panel) => panel.id === id);

export const isPanelOffered = (panel: PanelDefinition, devMode: boolean): boolean => !panel.devOnly || devMode;

export const offeredPanelIds = (devMode: boolean): Set<string> =>
  new Set(listPanels().filter((panel) => isPanelOffered(panel, devMode)).map((panel) => panel.id));
