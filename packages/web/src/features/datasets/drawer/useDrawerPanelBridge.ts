import { useEffect } from "react";

import { useForgetGonePanes } from "./DatasetsDrawer";
import { useDatasetsDrawerStore, type DatasetsDrawerState } from "./datasetsDrawerStore";

import { useDockStore } from "@/features/scene/dock/dockStore";
import { isPanelOpenNow, openPanel } from "@/features/scene/dock/panelCommands";
import { drawerFacePanel } from "@/features/scene/dock/panelIds";
import { usePhoneSheetStore } from "@/features/scene/dock/phone/phoneSheetStore";

/** A write that asks to show something: the drawer opening, a face, a pick, an import's marks. */
const asksToShow = (state: DatasetsDrawerState, previous: DatasetsDrawerState): boolean =>
  state.open &&
  (!previous.open ||
    state.face !== previous.face ||
    // A pane opening asks to show; one closing or being forgotten (its Dataset left) does not.
    (state.openedSourceId !== previous.openedSourceId && state.openedSourceId !== null) ||
    (state.openedEntryId !== previous.openedEntryId && state.openedEntryId !== null) ||
    state.markedSourceIds !== previous.markedSourceIds ||
    state.picks !== previous.picks ||
    // A face asked for again, with its Panel closed since: no other field changes.
    state.faceAsks !== previous.faceAsks);

/**
 * The drawer store stays the intent API (spec §6, R13): every write that asks to show a face shows
 * its Panel through the seam (opened, or brought to front); the face's Panel closing, however it
 * closes, closes the store.
 */
export const useDrawerPanelBridge = (): void => {
  // The panes' forgetting holds whichever Panel is mounted (a Panel behind a tab is not).
  useForgetGonePanes();
  useEffect(() => {
    const show = () => {
      const { open, face } = useDatasetsDrawerStore.getState();
      if (open) openPanel(drawerFacePanel(face));
    };
    show();
    const stopDrawer = useDatasetsDrawerStore.subscribe((state, previous) => {
      if (asksToShow(state, previous)) show();
    });

    // Closing: when the Panels' open set changes (from any route), the store follows. It is closed
    // if and only if it is open and neither drawer Panel is. Not face by face: a pick changes the
    // face while both Panels are open, so the face says nothing about which Panel a person closed.
    const anyDrawerPanelOpen = () => isPanelOpenNow("datasets") || isPanelOpenNow("connector-library");
    let wasOpen = anyDrawerPanelOpen();
    /** Run on every change of the Panels' open set, from any route: the dock, and the phone sheet's tabs. */
    const followPanels = () => {
      const isOpen = anyDrawerPanelOpen();
      const { open, setOpen } = useDatasetsDrawerStore.getState();
      if (wasOpen && !isOpen && open) setOpen(false);
      wasOpen = isOpen;
    };
    const stopDock = useDockStore.subscribe(followPanels);
    const stopSheet = usePhoneSheetStore.subscribe(followPanels);
    return () => {
      stopDrawer();
      stopDock();
      stopSheet();
    };
  }, []);
};
