
import { importedConnector } from "../importedConnector";
import { trustgraphConnector } from "../trustgraphConnector";
import { wikidataConnector } from "../wikidataConnector";

import { registerConnectors } from "@/entities/query/model/connector";

/**
 * The static connector registry; its keys are the single source of truth for
 * {@link ConnectorId} via `keyof typeof connectorDefs`.
 */
export const connectorDefs = {
  wikidata: wikidataConnector,
  // Session-only files (Graphify `graph.json`, NetworkX node-link). Registered last so
  // registry-order picks (first `seed`/`path` connector) keep resolving to Wikidata.
  imported: importedConnector,
  // The local TrustGraph, live (docs/plans/trustgraph-connector.md). Last: it does no seed or
  // path, and adding it changes no registry-order pick.
  trustgraph: trustgraphConnector,
} as const;

export type ConnectorId = keyof typeof connectorDefs;

// Boot-time registration; this module is imported once from `main.tsx`.
registerConnectors(Object.values(connectorDefs));
