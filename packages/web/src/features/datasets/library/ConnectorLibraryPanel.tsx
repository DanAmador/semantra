import { LibraryFaceBody } from "@/features/datasets/drawer/DatasetsDrawer";
import { panelPaneId } from "@/features/datasets/drawer/paneId";
import type { PanePlacement } from "@/features/datasets/drawer/panePlacement";
import { closePanelById } from "@/features/scene/dock/panelCommands";

/** A Panel shows a pane in its own place, never beside it (spec R13): the Layout puts things beside. */
const PUSH: PanePlacement = { mode: "push" };
/** Its own pane id: both Panels can show a pane at once. */
const PANE_ID = panelPaneId("connector-library");

/** The Datasets drawer's Library face as a Panel (spec R13): the Connector library, its pane in its own place. */
export const ConnectorLibraryPanel = () => (
  <div className="flex h-full min-h-0 flex-col">
    <LibraryFaceBody placement={PUSH} onClose={() => closePanelById("connector-library")} paneId={PANE_ID} />
  </div>
);
