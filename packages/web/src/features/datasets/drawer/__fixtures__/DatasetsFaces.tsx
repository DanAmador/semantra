import { DATASETS_COPY } from "../datasetsCopy";
import { useForgetGonePanes } from "../DatasetsDrawer";
import { useDatasetsDrawerStore } from "../datasetsDrawerStore";
import { DatasetsPanel } from "../DatasetsPanel";

import { ConnectorLibraryPanel } from "@/features/datasets/library/ConnectorLibraryPanel";

/**
 * The Datasets faces as the docked layout shows them, for a test that needs no dockview: while the
 * drawer store is open, the Panel of the face it shows (as `useDrawerPanelBridge` opens it), in a
 * region named "Datasets" as a Panel's tab names it, marked as a Panel's root is (`PanelContent`), so
 * the Scene's keys leave the keys pressed in it alone. It forgets gone panes as the bridge does.
 */
export const DatasetsFaces = () => {
  useForgetGonePanes();
  const open = useDatasetsDrawerStore((state) => state.open);
  const face = useDatasetsDrawerStore((state) => state.face);
  if (!open) return null;
  return (
    <section aria-label={DATASETS_COPY.heading} data-semantra-panel={face === "library" ? "connector-library" : "datasets"}>
      {face === "library" ? <ConnectorLibraryPanel /> : <DatasetsPanel />}
    </section>
  );
};
