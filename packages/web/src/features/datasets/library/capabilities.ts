import { connectorRegistry, type ConnectorDefinition, type ConnectorId } from "@/entities/query/model/connector";
import { CODE_CONNECTOR_OFFERINGS, type ConnectorEntry } from "@/entities/query/model/connectorEntries";

/**
 * The Capabilities a person is told of (CONTEXT.md: load, search, expand, path, match, semantic),
 * in the order their chips read. The Connector library (#195) spells them out for each entry, and a
 * Dataset's pane lists the ones it has.
 */
export const CAPABILITIES = ["load", "search", "expand", "path", "match", "semantic"] as const;

export type Capability = (typeof CAPABILITIES)[number];

type Offering = Pick<ConnectorDefinition, "capabilities" | "supportsRemoteOperation">;

/**
 * Whether a code connector offers each Capability. The code says it in two places: the grammar's
 * own words (`ConnectorCapability`, which has `seed`, bringing one node in by name, and no `match`)
 * and the operations it carries out (`supportsRemoteOperation`). This is the one place the two are
 * read as the six a person is told: bringing one node in by name is Search, and Expand and Match
 * are offered by whoever carries out their operation.
 */
const OFFERS: Record<Capability, (connector: Offering) => boolean> = {
  load: (connector) => connector.capabilities.has("load"),
  search: (connector) => connector.capabilities.has("search") || connector.capabilities.has("seed"),
  expand: (connector) => connector.capabilities.has("expand") || connector.supportsRemoteOperation("expand"),
  path: (connector) => connector.capabilities.has("path"),
  match: (connector) => connector.supportsRemoteOperation("match"),
  semantic: (connector) => connector.capabilities.has("semantic"),
};

/** The Capabilities an offering reads as, in the order their chips read. */
const capabilitiesOf = (connector: Offering): Capability[] =>
  CAPABILITIES.filter((capability) => OFFERS[capability](connector));

/** The Capabilities a code connector offers, in the order their chips read. None until it is registered. */
export const offeredCapabilities = (connectorId: ConnectorId | undefined): Capability[] => {
  const connector = connectorId ? connectorRegistry.get(connectorId) : undefined;
  return connector ? capabilitiesOf(connector) : [];
};

/**
 * The Capabilities a code connector offers, where nothing has registered it (#201): a page with no
 * Scene, which does not register the code connectors because that loads the Scene's code. Read
 * the same way from what each one declares (`CODE_CONNECTOR_OFFERINGS`, pinned to the registered
 * ones), so the Connectors page and the drawer cannot differ.
 */
export const declaredCapabilities = (connectorId: ConnectorId): Capability[] => {
  const declared = CODE_CONNECTOR_OFFERINGS[connectorId];
  return capabilitiesOf({
    capabilities: declared.capabilities,
    supportsRemoteOperation: (operation) => declared.operations.has(operation),
  });
};

/**
 * The Capabilities of a Dataset: its code connector's, less Similar when it stores no meaning (a
 * file without vectors, read by the code connector that reads files, `storesMeaning`).
 */
export const datasetCapabilities = (connectorId: ConnectorId | undefined, sourceId: string): Capability[] => {
  const connector = connectorId ? connectorRegistry.get(connectorId) : undefined;
  const offered = offeredCapabilities(connectorId);
  return connector?.storesMeaning && !connector.storesMeaning(sourceId)
    ? offered.filter((capability) => capability !== "semantic")
    : offered;
};

/**
 * What an entry's Datasets can do, from its code connector's Capabilities: Similar only where they
 * store meaning. One with a Ready mapping stores it only when its entry says so, whether it reads
 * dropped files (a Corpus) or fetches and then reads (an Obsidian vault; GitHub does not); a
 * Dataset fetched with none is its code connector's own (Wikidata, TrustGraph).
 */
export const entryOffers = (capabilities: Capability[], entry: ConnectorEntry | null): Capability[] => {
  const stores = entry ? !entry.working.readyMapping || entry.working.storesMeaning === true : false;
  return stores ? capabilities : capabilities.filter((capability) => capability !== "semantic");
};

/** The Capabilities of the code connector that reads dropped files: what a file's Dataset can do, whatever read it. */
export const fileCapabilities = (): Capability[] =>
  entryOffers(
    offeredCapabilities(connectorRegistry.all().find((connector) => connector.materialization === "client-import")?.id),
    null,
  );
