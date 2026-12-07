import { createContext, useContext } from "react";

import { DATASETS_PANE_ID } from "./datasetsDrawerStore";

import { panelElementId, type PanelId } from "@/features/scene/dock/panelIds";

/**
 * The element id of the pane a face shows. The drawer has one pane at a time, so it keeps
 * `DATASETS_PANE_ID`; each Panel gives its face its own (two Panels can show a pane together), so
 * a row's `aria-controls`, the pane's id and the focus lookup all agree.
 */
export const PaneIdContext = createContext<string>(DATASETS_PANE_ID);
export const usePaneId = (): string => useContext(PaneIdContext);

/** The pane id of a drawer face's Panel: `semantra-panel-<id>-pane`. The Panel and every lookup of its pane say it here. */
export const panelPaneId = (panel: Extract<PanelId, "datasets" | "connector-library">): string => `${panelElementId(panel)}-pane`;
