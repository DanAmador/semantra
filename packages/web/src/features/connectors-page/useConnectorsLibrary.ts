import { useEffect, useState } from "react";

import { loadSavedMappings } from "@/entities/query/lib/importedConnector/savedMappings";
import { useLibraryGroups, type LibraryGroup } from "@/features/datasets/library/libraryEntries";
import { useSceneOpenBehind } from "@/features/shell/workbench/sceneBehind";

/**
 * The Connector library as the Connectors page draws it (#201): the drawer's own groups
 * (`useLibraryGroups`), so the page lists what the Library face lists. Opened on its own the page
 * has no Scene's boot behind it, so it reads Your mappings from this browser itself; `settled` is
 * false until it has, so an address of one of them is not called empty before it could be found.
 *
 * A private Connector is in the groups once its pack has registered it, which the Scene's boot
 * does (`bootScene`): the page does not load a pack itself, since a pack brings the Scene's code.
 */
export const useConnectorsLibrary = (): { groups: LibraryGroup[]; settled: boolean } => {
  const sceneOpen = useSceneOpenBehind();
  const groups = useLibraryGroups();
  const [read, setRead] = useState(false);
  useEffect(() => {
    // With a Scene alive behind the page, its boot has read them already.
    if (sceneOpen) return;
    let live = true;
    void loadSavedMappings().finally(() => {
      if (live) setRead(true);
    });
    return () => {
      live = false;
    };
  }, [sceneOpen]);
  return { groups, settled: sceneOpen || read };
};
