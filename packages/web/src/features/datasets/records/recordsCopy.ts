import type { PluralMessage } from "@/features/datasets/drawer/datasetsCopy";

/**
 * The words of a Dataset's data (#202): the pane's Data tab and the table of a kind's nodes or a
 * relation's links. Each sentence is one message with named slots, and a count's plural forms are
 * whole messages (`fillMessage` / `fillPlural` in `datasetsCopy.ts`). No em dashes.
 *
 * A row is a node or a link and a column is a field, as CONTEXT.md names them.
 */
export const RECORDS_COPY = {
  /** The pane's second tab, beside Shape. */
  tabData: "Data",
  /** The picker: which kind's nodes, or which relation's links, the table shows. */
  pickTable: "Kind or relation",
  kinds: "Kinds",
  relations: "Relations",
  /** One entry of the picker: "Part (59)". */
  tableOption: "{name} ({count})",
  search: "Search {name}",
  clearSearch: "Clear the search",
  /** The column every row is called by, and a link's two ends. App words, so not in the mono face. */
  nameColumn: "Name",
  fromColumn: "From",
  toColumn: "To",
  /** A node's place, `[x, y, z]`, which the read made from the file's own fields. */
  placeColumn: "Place",
  /** A header, as its button is named: what a press does next. */
  sortAscending: "Sort by {column}, ascending",
  sortDescending: "Sort by {column}, descending",
  sortOff: "Stop sorting by {column}",
  /** The table, as a reader hears it: "Part, 59 nodes". */
  tableLabel: "{name}, {count}",
  nodes: { one: "{count} node", other: "{count} nodes" },
  links: { one: "{count} link", other: "{count} links" },
  /** With a search: "28 of 59 nodes". `{count}` is how many were found, `{all}` the whole count's message. */
  found: "{count} of {all}",
  /** A live Dataset has only what was fetched. */
  soFar: "{count} so far",
  fields: { one: "{shown} of {count} field", other: "{shown} of {count} fields" },
  /** Under the table: the count, the fields and that nothing here is edited. */
  summary: "{rows}, {fields}. Read only.",
  /** What the keyboard does in the table, for a reader. */
  keys: "Arrow keys move through the rows, and up from the first row to the headers, where Enter sorts. Space marks a row. Enter shows it in the Scene. Escape takes the mark off.",
  /** On a row the search found only in a field the table does not show. */
  matchesIn: "matches in {field}",
  /** Under the full table. */
  hint: "Click a row to mark it. Enter or a double click shows it in the Scene. A header sorts.",
  empty: "Nothing here yet.",
  noMatch: "Nothing in {name} matches “{search}”.",
  booleanYes: "yes",
  booleanNo: "no",
  /** A marked row's offer, and what it is called for a reader: the node, or a link by both its ends. */
  show: "Show in the Scene",
  showNode: "Show {name} in the Scene",
  showLink: "Show the link from {from} to {to} in the Scene",
  /** In the offer's place: the node is not in the Scene, for no reason the table can name. */
  notInScene: "Not in the Scene now",
  /** A node not drawn yet (a big Dataset opens on its top level): its button brings it in, then shows it. */
  notDrawn: "Not drawn yet",
  bringIn: "Bring into the Scene",
  bringInNode: "Bring {name} into the Scene",
  /** The node is folded into its Group: showing it opens the Group first. */
  opensGroup: "Opens its Group “{group}”",
  opensItsGroup: "Opens its Group",
  /** The node's Dataset is hidden: its button shows the Dataset, then the node. */
  datasetHidden: "Its Dataset is hidden",
  showDataset: "Show the Dataset",
  showDatasetFor: "Show the Dataset, then {name}",
  /** A Query of the person's hides the node: it is named, and left as it is. */
  hiddenBy: "Hidden by “{query}”",
  /** Said in the pane when "Show in the Scene" could not show it. */
  noticeHiddenBy: "{name} is hidden by “{query}”, which stays as it is.",
  noticeNotInScene: "{name} is not in the Scene now.",
  noticeStillHidden: "{name} did not come into view in the Scene.",
  /** Said once a row is marked. */
  marked: "{name} is marked.",
  markedLink: "The link from {from} to {to} is marked.",
  columns: "Columns",
  /** Beside the Columns button: "11/30". */
  columnCount: "{shown}/{count}",
  columnsShowAll: "Show all",
  columnsReset: "Reset",
  alwaysShown: "always shown",
  fieldsNotShown: { one: "{count} field not shown.", other: "{count} fields not shown." },
  /**
   * The Scene's notice after a row of a Dataset's page was shown there (#205): what is shown, where
   * it came from, and the way back. A row that could not be shown says why instead.
   */
  tripShowing: "Showing {name} in the Scene…",
  tripShowingLink: "Showing the link from {from} to {to} in the Scene…",
  tripShown: "{name} is selected and framed. It came from the {table} table of {dataset}.",
  tripShownLink: "The link from {from} to {to} is selected and framed. It came from the {table} table of {dataset}.",
  backToRecords: "Back to its records",
  dismissTrip: "Dismiss this notice",
  /** The way to the Dataset's page (#205), under the pane's table. */
  openInFull: "Open in full",
  openInFullSays: "All its records, files and mapping, on a page.",
  /** A live Dataset's page has no files and no mapping: what it fetched, and its shape so far. */
  openInFullSaysLive: "What it has fetched so far, and its shape, on a page.",
} as const satisfies Record<string, string | PluralMessage>;
