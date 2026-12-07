import type { ComponentType } from "react";

import type { ConnectorEntry } from "@/entities/query/model/connectorEntries";

/**
 * What a Connector that takes a connection (`takes.kind === "connect"`) draws in the Connector
 * library's pane: connect an account, then pick what to bring in. The entry is data and says
 * nothing of how; the Connector's own feature module registers its pane here, keyed by the
 * entry's id, so the library names no Connector (AGENTS.md "Zero connector literals").
 *
 * Filled at the Scene's boot (`bootScene`): the library's pane is only drawn in the Scene's
 * Datasets drawer, so a page with no Scene never needs one.
 */

export interface ConnectPaneProps {
  entry: ConnectorEntry;
}

const panes = new Map<string, ComponentType<ConnectPaneProps>>();

/** Registers the pane an entry connects with; returns how to take it back. Registering again replaces it. */
export const registerConnectPane = (entryId: string, Pane: ComponentType<ConnectPaneProps>): (() => void) => {
  panes.set(entryId, Pane);
  return () => {
    if (panes.get(entryId) === Pane) panes.delete(entryId);
  };
};

/** The pane an entry connects with, or `undefined` when none is registered in this tab. */
export const connectPaneFor = (entryId: string): ComponentType<ConnectPaneProps> | undefined => panes.get(entryId);
