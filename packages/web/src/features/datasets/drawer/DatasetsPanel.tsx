import { DatasetsFace } from "./DatasetsDrawer";
import { panelPaneId } from "./paneId";
import type { PanePlacement } from "./panePlacement";

import { closePanelById } from "@/features/scene/dock/panelCommands";
import { tourAnchorProps } from "@/features/tour/tourAnchors";

/** A Panel shows a pane in its own place, never beside it (spec R13): the Layout puts things beside. */
const PUSH: PanePlacement = { mode: "push" };
/** Its own pane id: both Panels can show a pane at once. */
const PANE_ID = panelPaneId("datasets");

/**
 * The Datasets drawer's In the Scene face as a Panel (spec R13). The tab is its header, so it has
 * no heading or close button; its pane's close closes through the seam, and the drawer bridge
 * closes the drawer store with it.
 */
export const DatasetsPanel = () => (
  <div className="flex h-full min-h-0 flex-col" {...tourAnchorProps("datasets-panel")}>
    <DatasetsFace placement={PUSH} onClose={() => closePanelById("datasets")} paneId={PANE_ID} />
  </div>
);
