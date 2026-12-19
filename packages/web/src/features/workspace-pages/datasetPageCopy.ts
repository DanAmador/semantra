/**
 * A Dataset's page's words (#205), in the prototype's wording where the owner kept it (#203
 * rulings 12 and 15). Each sentence is one message with named slots, and a count's plural forms
 * are whole messages, as in `workspaceCopy.ts`. No em dashes. It imports nothing, so the page that
 * opens with no Scene behind it loads nothing of the Scene through its words.
 *
 * A node's or a link's data are its fields (CONTEXT.md); "records" is only the ruled "Back to its
 * records" and the pane's "All its records, files and mapping, on a page."
 */
export const DATASET_PAGE_COPY = {
  /** The browser tab while the page's own code arrives. */
  loadingTitle: "Dataset",

  /** The three parts. A live Dataset's Mapping is its shape so far. */
  parts: {
    label: "Parts of {name}",
    records: "Records",
    files: "Files",
    mapping: "Mapping",
    shapeSoFar: "Shape so far",
  },

  switchDataset: "Switch Dataset",
  /** The menu's heading, and its way back to the overview. */
  inScene: "Datasets in the Scene",
  overview: "Workspace overview",

  records: {
    rail: "Kinds and relations",
    kinds: "Kinds",
    relations: "Relations",
    /** A live Dataset's table holds only what was fetched. */
    liveNote:
      "This is what was fetched so far: {nodes} and {links}, brought in by {queries}. {name} holds far more. A Query in the Scene brings in more, and it shows up here.",
    nodes: { one: "{count} node", other: "{count} nodes" },
    links: { one: "{count} link", other: "{count} links" },
    queries: { one: "{count} Query", other: "{count} Queries" },
  },

  files: {
    /** The two honest notes (#203 ruling 12), at the top of Files. */
    asReadLead: "Shown as read, not as dropped.",
    asRead:
      "Semantra keeps what it read from a file, not the file itself. What you see and download here is that data written out again: the same content, though spacing and the order of keys can differ from the file you dropped.",
    goneLead: "Gone after a reload.",
    gone: "These files are held only while this tab is open. Reload it and they are gone, and this Dataset with them. Keeping copies of your files is part of saved Workspaces, with Pro.",
    /** The same, in a build with Pro off (#182), such as the store's Obsidian plugin (ticket 292). */
    goneFree: "These files are held only while this tab is open. Reload it and they are gone, and this Dataset with them.",
    bundledLead: "This one survives a reload.",
    bundled: "It is the sample bundled with Semantra, so it comes back on its own.",
    /** A Dataset whose files this tab no longer holds. */
    noFiles: "Its files are no longer in this tab. Drop them again to see them here.",
    bundledTag: "Bundled",
    asDropped: "{size} as dropped",
    writtenOut: "{size} written out again",
    lineCount: { one: "{count} line", other: "{count} lines" },
    /** While the Worker writes the whole file out again, for its size, its lines and the download. */
    measuring: "measuring it written out again…",
    /** The Worker could not write it out again: the page shows the file, and says so. */
    measureFailed: "its size written out again could not be measured",
    gaveLead: "It gave",
    keys: "Its top-level keys",
    key: "Key",
    holds: "Holds",
    became: "Became",
    notRead: "Not read",
    leftOut: "Left out: {fields}, lists of lists.",
    hidden: "Hidden by a correction: {fields}.",
    /** The viewer's head: how much of the file shows. */
    firstPart: "The first {shown} of {size}",
    firstPartUnmeasured: "The first {shown}",
    whole: "The whole file",
    linesShown: "lines 1 to {shown} of {total}",
    linesShownUnmeasured: "lines 1 to {shown}",
    writtenTag: "Written out again",
    /** The viewer's box, for a reader: "shelf_graph.json, written out again". */
    viewer: "{name}, written out again",
    download: "Download the file",
    downloadTitle: "Download {name}, written out again with two spaces to a step",
    downloadFailed: "{name} could not be written out again.",
    next: "Show the next {size}",
  },

  mapping: {
    blueprint: "Blueprint",
    blueprintSoFar: "Blueprint, so far",
    /** Over the map: "2 kinds, 4 relations. Pick one: its sentence lights up." */
    counts: "{kinds}, {relations}.",
    pick: "Pick one: its sentence lights up.",
    kinds: { one: "{count} kind", other: "{count} kinds" },
    relations: { one: "{count} relation", other: "{count} relations" },
    howRead: { one: "How the file was read", other: "How {count} files were read" },
    /** Read only here (#203 ruling 13): one place to correct. */
    readOnly: "Read only here. A correction is made in the Mapping panel, in the Scene.",
    openPanel: "Open the Mapping panel in the Scene",
    relationsHeading: "Relations",
    /** A live Dataset: no files, no Mapping. */
    howLive: "How it is read",
    live: "{name} is fetched, not read from a file, so it has no Mapping and no sentences. The map is the shape of what {queries} brought in so far, and it fills in as you fetch.",
    liveQueries: "See its Queries in the Scene",
    nothingYet: "Nothing fetched yet.",
  },

  /** A Dataset that is not in the Scene (#203 ruling 15). */
  notHere: {
    title: "Not in this Workspace",
    description: "A Dataset's page shows a Dataset that is in the Scene.",
    heading: "No Dataset “{id}” is in the Scene",
    body: "It may have been removed, or the tab was reloaded since its files were dropped. Dropped files do not survive a reload. Drop them again to bring the Dataset back.",
    overview: "Open the Workspace overview",
    scene: "Back to the Scene",
  },
} as const;
