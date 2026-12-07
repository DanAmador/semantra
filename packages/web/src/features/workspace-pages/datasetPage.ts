/**
 * The way to a Dataset's page (#205), and how its address reads. Everything that leads there asks
 * here: the links to Records, Files and Mapping on a Dataset's card and its name, a kind or a
 * relation picked on its Blueprint, and "Open in full" on the drawer's pane. The page reads its
 * part, its table and its search back from the same address, so a link and the page cannot
 * disagree on how either is written.
 *
 * The route (`ROUTES.datasetPage`, its paths written by `datasetPagePath`) is mounted under
 * `AppLayout` in `AppRouter.tsx`, beside `/workspace`: a path outside it, or one that falls to the
 * `*` redirect, is rendered without the layout, which unmounts the Scene's layer and with it the
 * Scene the page is about. Plain strings only: the page module that opens with no Scene behind it
 * imports this.
 */

import { datasetPagePath } from "@/shared/config/routes";

/** The three parts of a Dataset's page, each at its own address. A live Dataset has no Files part. */
export type DatasetPagePart = "records" | "files" | "mapping";

/** A kind's nodes or a relation's links, by the key its Blueprint names it with. */
export interface DatasetPageTable {
  type: "kind" | "relation";
  key: string;
}

/** What on a Dataset's page a link opens: a part, and on Records one kind's or one relation's table. */
export interface DatasetPageTarget {
  part: DatasetPagePart;
  table?: DatasetPageTable;
}

/**
 * The address parameters of the Records part: `kind=Part` or `relation=contains` picks the table,
 * and `q` is the search (`RECORDS_SEARCH_PARAM`, which "Open in full" adds).
 */
const TABLE_PARAMS = { kind: "kind", relation: "relation" } as const satisfies Record<DatasetPageTable["type"], string>;

/** The parts that have an address segment of their own; Records is the page's bare address. */
const PART_SEGMENTS: readonly DatasetPagePart[] = ["files", "mapping"];

/**
 * The address of a Dataset's page, on one part: `/workspace/datasets/<id>` for Records (with
 * `?kind=` or `?relation=` for one table), `/files` and `/mapping` after it for the others.
 */
export const datasetPageHref = (datasetId: string, target: DatasetPageTarget): string => {
  if (target.part !== "records") return datasetPagePath(datasetId, target.part);
  const path = datasetPagePath(datasetId);
  const { table } = target;
  return table ? `${path}?${TABLE_PARAMS[table.type]}=${encodeURIComponent(table.key)}` : path;
};

/**
 * Which part an address segment names: none is Records, and so is `records` written out. `null`
 * for a segment that names no part, which the page sends to its bare address.
 */
export const datasetPagePart = (segment: string | undefined): DatasetPagePart | null => {
  if (segment === undefined || segment === "" || segment === "records") return "records";
  return (PART_SEGMENTS as readonly string[]).includes(segment) ? (segment as DatasetPagePart) : null;
};

/**
 * The table an address asks for: `kind=` first, then `relation=`. An empty key is a kind or
 * relation too (nodes the files give no kind). `null` when it asks for none: the first kind shows.
 */
export const datasetPageTable = (params: URLSearchParams): DatasetPageTable | null => {
  for (const type of ["kind", "relation"] as const) {
    const key = params.get(TABLE_PARAMS[type]);
    if (key !== null) return { type, key };
  }
  return null;
};
