import type { TourAnchorKey } from "@/entities/query/model/querySequence";
import type { PanelId } from "@/features/scene/dock/panelIds";

/**
 * A beat whose anchor lives in a Panel opens that Panel first (spec §11, R20). Scene Queries is
 * everyone's Panel since ticket 072, so its anchor opens it like the others. A beat may also open the
 * Panel it sends the visitor to: the command palette's beat (ticket 073) points at the toolbar's
 * button and asks for a switch in Scene Queries.
 */
export const TOUR_ANCHOR_PANEL: Partial<Record<TourAnchorKey, PanelId>> = {
  "inspector-panel": "node-details",
  "datasets-panel": "datasets",
  "scene-queries-panel": "hierarchy-explorer",
  "command-palette": "hierarchy-explorer",
  // The Timeline beat's steps, in the Timeline Panel (scene-ux R14).
  filmstrip: "timeline",
};

export const panelForAnchor = (key: TourAnchorKey | undefined): PanelId | undefined =>
  key === undefined ? undefined : TOUR_ANCHOR_PANEL[key];
