import { TrustGraphConnectPane } from "./ui/TrustGraphConnectPane";

import { registerConnectPane } from "@/features/connectors/connectPanes";

/** The TrustGraph entry's id among the Connector entries (`connectorEntries.ts`). */
const TRUSTGRAPH_CONNECTOR_ENTRY_ID = "trustgraph";

let registered = false;

/** Registers the TrustGraph pane in the Connector library. Once per page load, from `bootScene`. */
export const registerTrustGraphConnector = (): void => {
  if (registered) return;
  registered = true;
  registerConnectPane(TRUSTGRAPH_CONNECTOR_ENTRY_ID, TrustGraphConnectPane);
};
