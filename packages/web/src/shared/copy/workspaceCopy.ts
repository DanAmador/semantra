import type { ConnectorEntryKind } from "@/entities/query/model/connectorEntries";

/**
 * The Workspace overview's words (#204), and the Workspace's name as the Scene card shows it. Each
 * sentence is one message with named slots, and a count's plural forms are whole messages, as in
 * `datasetsCopy.ts`. No em dashes. It imports types only, so the page that opens with no Scene
 * behind it loads nothing of the Scene through its words.
 */
export const WORKSPACE_COPY = {
  /** The name of the browser's Workspace, which is never saved (saved Workspaces come with Pro, #169). */
  browserName: "Workspace",
  /**
   * The Workspace's state, under the name on the Scene card and after it on the top bar's strip.
   * It does not say "kept in this browser": a reload does not bring the Workspace back (only the
   * static demo's opt-in "Continue where you left off" does), so the words must not promise it (#135).
   */
  notSaved: "Not saved",
  /** The Scene card's link to the overview, as a hint. */
  openOverview: "Open the Workspace overview",

  save: "Save Workspace",
  pro: "Pro",
  /** Why Save Workspace does nothing yet, as its hint and for a screen reader. */
  saveLocked: "Saving a Workspace is part of Pro.",

  figures: {
    label: "This Workspace in numbers",
    datasets: { one: "Dataset", other: "Datasets" },
    importedAndLive: "{imported} imported, {live} live",
    /** With a Dataset hidden in the Scene: why the nodes beside it count fewer than the cards do. */
    importedLiveHidden: "{imported} imported, {live} live, {hidden} hidden",
    nodes: { one: "node in the Scene", other: "nodes in the Scene" },
    links: { one: "{count} link", other: "{count} links" },
    queries: { one: "Query", other: "Queries" },
    timelines: { one: "Timeline", other: "Timelines" },
    /** Under Queries and Timelines: each is a count, and the way back to the Scene with its panel open. */
    openInScene: "Open in the Scene",
  },

  datasets: {
    heading: "Datasets",
    inScene: "{count} in the Scene",
    /** Over the cards: a Blueprint is a way into its Dataset's page (#205). */
    pickHint: "Pick a kind on a Blueprint to open its nodes, or a relation to open its links.",
    none: "No Datasets yet. Add data below, or in the Scene.",
  },

  card: {
    blueprint: "Blueprint",
    blueprintSoFar: "Blueprint, so far",
    /** A Blueprint's figure, for a screen reader: "Blueprint of Wikidata, so far". */
    blueprintOf: "Blueprint of {name}",
    blueprintOfSoFar: "Blueprint of {name}, so far",
    /** A Dataset with nothing to draw: nothing fetched, or its files gone after a reload. */
    nothingFetched: "Nothing fetched yet.",
    nothingInScene: "Nothing of it is in the Scene.",
    kinds: "Kinds",
    relations: "Relations",
    /** A kind on the map, for a screen reader: "code, 351". */
    kind: "{name}, {count}",
    /** After an arrow's chip, for a screen reader: ": code depends on code". */
    arrowEnds: ": {from} {meaning} {to}",
    foldRelations: ": {relations}",
    /** Several relations from a kind to itself, folded into one loop, with the links they hold together. */
    foldChip: "{relations} within {kind} · {count}",
    imported: "Imported",
    live: "Live",
    /** Hidden in the Scene with its eye, as the Datasets drawer has it ("Hide", "Show"). */
    hidden: "Hidden",
    hiddenTitle: "Hidden in the Scene. Show it with its eye in the Datasets Panel.",
    /** After a hidden Dataset's counts: they are its own, and none of them is in the Scene. */
    noneInScene: "none in the Scene",
    readWith: "Read with",
    fetchedBy: "Fetched by",
    yourMapping: "Read with your mapping",
    /** One of Your mappings read it, and was deleted since (#196). */
    mappingGone: "Read with a mapping that no longer exists",
    mappingGoneName: "“{name}”",
    inferred: "Read with a mapping inferred from its files",
    badge: { official: "Official", private: "Private", pro: "Pro" } satisfies Record<ConnectorEntryKind, string>,
    files: "Files",
    noFiles: "No files. It is fetched.",
    bundledSample: "Bundled sample",
    nodes: { one: "{count} node", other: "{count} nodes" },
    links: { one: "{count} link", other: "{count} links" },
    kindCount: { one: "{count} kind", other: "{count} kinds" },
    relationCount: { one: "{count} relation", other: "{count} relations" },
    soFar: "so far",
    canDo: "What it can do",
    open: "Open",
    /** The Open button, in full: where it goes. */
    openTitle: "Open {name} in the Scene's Datasets",
    /** The links to a Dataset's page (#205). */
    records: "Records",
    filesPart: "Files",
    mapping: "Mapping",
    shapeSoFar: "Shape so far",
  },

  addData: {
    lead: "Add data.",
    hint: "Drop files here, or anywhere on the Scene. The Connector or mapping that fits reads them, and the new Dataset joins this list.",
    /** A phone has no drag (094). */
    hintPhone: "Pick a file with the Import button. The Connector or mapping that fits reads it, and the new Dataset joins this list.",
  },

  kept: {
    heading: "Kept in this browser, until you reload",
    body: "Nothing here is saved. Reload the tab and the files you dropped are gone, with their Datasets. Only the bundled sample comes back on its own. With Pro, a saved Workspace opens on any device.",
  },

  /** Opened with no Scene alive behind the page. */
  empty: {
    title: "Workspace",
    heading: "Nothing is open",
    body: "Nothing is open in this tab yet. Open the Scene and add data. Each Dataset shows up here as soon as it is read.",
    openScene: "Open the Scene",
  },

  loading: "Reading the Scene…",
} as const;
