import type { TableRef } from "./recordsModel";

import { datasetPageHref } from "@/features/workspace-pages/datasetPage";

/** The address parameter a Dataset's page reads the table's search from. */
export const RECORDS_SEARCH_PARAM = "q";

/**
 * Where "Open in full" goes: the Dataset's page on its Records part, on the same table and with
 * the same search, so the page lands on the view it was opened from (`datasetPageHref`, #205).
 */
export const recordsPageHref = (datasetId: string, table: TableRef, search: string): string => {
  const href = datasetPageHref(datasetId, { part: "records", table: { type: table.type, key: table.key } });
  const text = search.trim();
  if (text === "") return href;
  const hashAt = href.indexOf("#");
  const path = hashAt < 0 ? href : href.slice(0, hashAt);
  const hash = hashAt < 0 ? "" : href.slice(hashAt);
  return `${path}${path.includes("?") ? "&" : "?"}${RECORDS_SEARCH_PARAM}=${encodeURIComponent(text)}${hash}`;
};
