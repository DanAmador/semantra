import type { ConnectorId } from "@/entities/query/lib/connectors";
import { connectorRegistry } from "@/entities/query/model/connector";

/**
 * Is this connector's data fetched live, right now, from its source (Wikidata),
 * rather than imported from a file? Read from the
 * connector's own `materialization` field, never from its id.
 */
export const isLiveConnector = (connectorId: ConnectorId | undefined): boolean =>
  connectorId !== undefined &&
  connectorRegistry.get(connectorId)?.materialization === "client-fetch";
