import { connectorEntries } from "@/entities/query/model/connectorEntries";
import { declaredCapabilities, entryOffers, type Capability } from "@/features/datasets/library/capabilities";
import type { LibraryEntry, LibraryGroup } from "@/features/datasets/library/libraryEntries";
import { connectorPagePath } from "@/shared/config/routes";

/**
 * The Connectors page's facts (#201): every Connector in the Connector library, each at an address
 * of its own, drawn with no Scene. Pure over the library's groups (`libraryGroups`), so the page
 * lists exactly what the drawer's Library face lists: a private Connector that is not available
 * here is in no group, so it has no card and its address answers nothing.
 */

/**
 * A Connector's own id in its address: its entry's id, or for one of Your mappings, its Ready
 * mapping's (a saved one's starts `saved:`, which no entry's does). A published community
 * connector will have one of its own here.
 */
export const connectorPageId = (entry: LibraryEntry): string =>
  entry.type === "connector" ? entry.connector.id : entry.ready.id;

/** The address of a Connector's page. */
export const connectorPageHref = (entry: LibraryEntry): string => connectorPagePath(connectorPageId(entry));

/** The entry an address names: a Connector first, then one of Your mappings. */
export const entryOfPage = (groups: readonly LibraryGroup[], id: string): LibraryEntry | undefined => {
  const entries = groups.flatMap((group) => group.entries);
  return (
    entries.find((entry) => entry.type === "connector" && entry.connector.id === id) ??
    entries.find((entry) => entry.type === "mapping" && entry.ready.id === id)
  );
};

/**
 * What an entry can do, read from what its code connector declares (`declaredCapabilities`): the
 * page registers no code connector, since that loads the Scene's code. One of Your mappings is
 * read by the code connector that reads files, as every Connector that reads files is.
 */
export const pageCapabilities = (entry: LibraryEntry): Capability[] => {
  if (entry.type === "connector") return entryOffers(declaredCapabilities(entry.connector.working.connectorId), entry.connector);
  const reader = connectorEntries().find((connector) => connector.working.by === "reading");
  return reader ? entryOffers(declaredCapabilities(reader.working.connectorId), null) : [];
};
