import type { Capability } from "./capabilities";

import type { PluralMessage } from "@/features/datasets/drawer/datasetsCopy";

/**
 * The Connector library's words (#195). Each sentence is one message with named slots, and a
 * count's plural forms are whole messages (`fillMessage` / `fillPlural` in `datasetsCopy.ts`), so a
 * translation replaces messages and never has fragments glued together in code. No em dashes.
 *
 * Nothing here names a Connector: each one's own words come with its entry
 * (`ConnectorLibraryWords` in `connectorEntries.ts`), a private Connector's with its pack.
 */

/** What a Capability does, in a sentence: for an entry that reads files, and for one that fetches. */
export interface CapabilitySays {
  reads: string;
  fetches: string;
}

/** One sentence that is true either way. */
const both = (says: string): CapabilitySays => ({ reads: says, fetches: says });

/**
 * Each Capability's chip, and what it does in a sentence. The sentence depends on how the entry
 * works, since the same Capability is carried out differently: a file's Dataset is all there once
 * read, so Load brings the whole of it, while a Connector that fetches only has what was kept from
 * earlier fetches to bring back. Each sentence is checked against what the code connectors do
 * (`importedConnector.ts`, `wikidataConnector.ts`). A new Capability must be named here.
 */
export const CAPABILITY_WORDS: Readonly<Record<Capability, { word: string; says: CapabilitySays }>> = {
  load: {
    word: "Load",
    says: {
      reads: "Brings the whole Dataset into the Scene at once.",
      fetches: "Brings what is already kept for the Dataset into the Scene.",
    },
  },
  search: {
    word: "Search",
    says: {
      reads: "Finds nodes by name.",
      fetches: "Finds things by name and brings the one you pick into the Scene.",
    },
  },
  expand: { word: "Expand", says: both("Brings in a node's neighbours.") },
  path: { word: "Path", says: both("Finds how two nodes connect.") },
  match: { word: "Match", says: both("Finds the nodes of one kind that fit the conditions you give.") },
  semantic: { word: "Similar", says: both("Finds the nodes closest in meaning to your words.") },
};

export type LibraryGroupId = "official" | "private" | "pro" | "mine";

/** Each group's heading and the sentence beside it. */
export const GROUP_WORDS: Readonly<Record<LibraryGroupId, { title: string; says: string }>> = {
  official: { title: "Official", says: "Made and kept up by Semantra." },
  private: { title: "Private", says: "Only where it has been made available." },
  pro: { title: "Pro connectors", says: "Included in Pro. Nothing is sold one by one." },
  mine: { title: "Your mappings", says: "Saved from the sentences, kept in this browser." },
};

export const LIBRARY_COPY = {
  /** Your mappings, with none saved yet. */
  noMappings:
    "None yet. Drop a file of a shape nothing fits, correct its sentences and save them. The next file like it is then read the same way.",
  badgeOfficial: "Official",
  badgePrivate: "Private",
  badgePro: "Pro",
  /** After a locked Pro connector's badge, for a screen reader. */
  badgeLocked: "needs Pro",
  /** On a closed row whose entry read, or fetches, Datasets that have nodes in the Scene now. */
  inSceneMark: { one: "{count} Dataset in the Scene", other: "{count} Datasets in the Scene" },
  /** In the pane: each Dataset the entry read, or fetches, with its files by name. */
  itsDatasets: "Its Datasets",
  /** A Dataset a Connector fetches has no files. */
  inSceneFetched: "fetched on demand",
  /** One of them with no node in the Scene: hidden with its eye, or nothing fetched yet. */
  inSceneNothing: "Nothing of it is in the Scene now.",
  /** A Dataset's name there goes to its row on the In the Scene face. */
  inSceneOpen: "Show {name} on In the Scene",
  /** A row's chips, as a list: "What Graphify can do". */
  canDoOf: "What {name} can do",
  /** A Connector whose entry brings no words of its own: what it takes says it. */
  takesFiles: "Reads {files}",
  takesSearch: "Fetches. Search to start",
  takesUrl: "Fetches from an address",
  takesConnect: "Fetches. Connect an account to start",
  aboutFiles: "It reads {files}.",
  aboutSearch: "No files to drop. It fetches what a search asks for.",
  aboutUrl: "It fetches from an address set for it.",
  aboutConnect: "Connect an account, then pick what to bring in from it.",
  /** One of Your mappings, by the files it reads. */
  mappingTakes: { one: "Reads a file with {keys}", other: "Reads {count} files" },
  mappingAbout: { one: "One file with {keys} at the top.", other: "{count} files, dropped together." },
  mappingTakesPlain: { one: "Reads a file of the shape it was saved on", other: "Reads {count} files" },
  mappingAboutPlain: { one: "One file, of the shape it was saved on.", other: "{count} files, dropped together." },

  /** An entry's pane, as a landmark: "Graphify, in the Connector library". */
  paneLabel: "{name}, in the Connector library",
  /** The pane's eyebrow: what the entry is, and how it works. */
  eyebrow: "{kind} · {way}",
  kindOfficial: "Official connector",
  kindPrivate: "Private connector",
  kindPro: "Pro connector",
  kindMine: "Your mapping",
  wayReads: "reads files",
  wayFetches: "fetches",

  blueprint: "Blueprint",
  /** The Blueprint's tag: drawn from a summary, or a sample written by hand for a Connector that fetches. */
  tagPreview: "Preview",
  tagSample: "Sample",
  blueprintCounts: "{kinds}, {relations}. Nothing is loaded, so no counts.",
  kindCount: { one: "{count} kind", other: "{count} kinds" },
  relationCount: { one: "{count} relation", other: "{count} relations" },
  /** A saved mapping from before summaries were kept (#193). */
  noBlueprint: "No Blueprint is kept with it yet. It keeps one the next time it reads a drop.",
  legend: "What the lines mean",

  canDo: "What it can do",
  /** A Tool a Connector adds of its own, on a row of its own. */
  tool: "Tool",
  /** Why the missing Capabilities are missing, when the entry does not say. */
  notOfferedFiles: "Similar needs a Dataset that stores meaning. A file does not.",
  notOffered: "{name} does not offer these yet.",

  howItReads: "How it reads a file",
  itsSentences: "Its sentences",
  /** A Connector that fetches has no Mapping. */
  howItFetches: "How it reads",
  fetchesSays: "It fetches, so there is no Mapping to show. It runs the Queries you write and brings back what they ask for.",
  relations: "Relations",

  metaOfficial: "Official. Made and kept up by Semantra.",
  metaPrivate: "Private. It is here because it was made available here.",
  metaPro: "A Pro connector. Included in Pro, along with saved Workspaces.",
  metaMine: "One of your mappings. Kept in this browser.",

  /** An entry's own drop zone: it reads the files with that entry, whatever else fits. */
  dropHere: { one: "Drop the file here.", other: "Drop the {count} files here." },
  /** On a phone, which has no drag (094). */
  dropHerePhone: { one: "Choose the file.", other: "Choose the {count} files." },
  dropSays: { one: "It is read with {name}, whatever else fits.", other: "They are read with {name}, whatever else fits." },
  chooseFiles: { one: "Choose a file", other: "Choose files" },
  /**
   * An entry that also opens a file from a link (#272): the address, the configured one filled in when
   * there is one, and nothing fetched until the button is pressed.
   */
  linkLabel: "Link to a {name} file",
  linkPlaceholder: "https://…/mathlib-proofmap.ndjson.gz",
  openLink: "Open from link",
  linkSays: "Fetched only when you press it, unpacked as it arrives.",
  /** The hidden file input's name, for a screen reader: "File for Graphify". */
  filesFor: { one: "File for {name}", other: "Files for {name}" },
  /**
   * A Connector that takes a search: its own Dataset is searched, whatever Dataset the command
   * palette is on, and its matches are listed under the field. Picking one fetches it.
   */
  searchLabel: "Search {name}",
  searchPlaceholder: "Search {name}, for example {example}",
  search: "Search",
  searching: "Searching {name}…",
  /** The matches, as a list: "Matches in Wikidata". */
  searchMatches: "Matches in {name}",
  /** On a match: what picking it does. */
  searchFetch: "Fetch {match} into the Scene",
  searchNone: "{name} has no match for “{term}”.",
  /** Too few letters for it to search. */
  searchShort: "Type a few more letters to search {name}.",
  /** The search did not come back. Nothing else is searched in its place. */
  searchUnreachable: "{name} could not be reached, so nothing was searched. Try again in a moment.",
  /** The match was picked, and fetching it failed. */
  searchFetchFailed: "{match} could not be fetched from {name}.",
  /** No Dataset in the Scene goes through this Connector, so there is nothing of its own to search. */
  searchNotInScene: "{name} is not in this Scene, so there is nothing to search from here.",
  /** A Connector that takes a URL: where it fetches from is set for the whole app, not here. */
  urlSays: "It fetches from the server this Semantra is connected to, so there is nothing to add here.",
  /** A Connector that takes a connection, with no way to connect drawn in this build. */
  connectMissing: "It cannot be connected here.",
  /** At the top of the Library face: to the Connectors page (#201), where each has a page of its own. */
  connectorsPage: "All Connectors, each on its own page",
  /** One of Your mappings, in its pane (#196): renamed in a dialog, deleted after asking. */
  rename: "Rename",
  delete: "Delete",
  renameTitle: "Rename mapping",
  renameSays: "Datasets read with it show the new name. Nothing is read again.",
  renameName: "Name",
  renameCancel: "Cancel",
  renameAction: "Rename mapping",
  /** Under the name: another of Your mappings has it already, whatever its case and spaces. */
  renameTaken: "You have a mapping with this name.",
  deleteTitle: "Delete “{name}”?",
  deleteSays: "The next drop of this shape is no longer read with it. It can't be brought back.",
  /** The Datasets in the Scene read with it, by name: they stay as they were read. */
  deleteUsed: {
    one: "{count} Dataset in the Scene was read with it: {names}. It stays as it was read, and says its mapping no longer exists.",
    other:
      "{count} Datasets in the Scene were read with it: {names}. They stay as they were read, and say their mapping no longer exists.",
  },
  deleteUnused: "No Dataset in the Scene was read with it.",
  deleteKeep: "Keep it",
  deleteAction: "Delete mapping",
  /** A Pro connector without Pro: what it is stays visible, using it does not. */
  proTitle: "{name} is a Pro connector",
  proSays:
    "Pro includes every Pro connector, and keeps your Workspaces so they open on any device. Nothing is sold one by one.",
} as const satisfies Record<string, string | PluralMessage>;

/**
 * A Ready mapping's sentences in the library (#195): read, never corrected there. The Mapping
 * panel's own templates say what each kind is called and placed by (`SENTENCES`); these say the
 * rest with nothing loaded, so without counts or file names.
 */
export const LIBRARY_SENTENCES = {
  /** What a file must have to be read with it. `{parts}` lists its collections. */
  fileFits: "Fits a file that has {parts}.",
  collection: "{key}",
  collectionWith: "{key} (with {fields})",
  /** Each file's label, when there is more than one. */
  fileOf: "File {index} of {count}",
  /** One node-link file, whose kinds come from a field of its nodes. */
  everyKind: "Every kind",
  nodesFrom: "Nodes come from {key}.",
  nodesFromSplit: "Nodes come from {key}, split into kinds by their {field}.",
  /** A kind read from collections. */
  kindFrom: "They come from {sources}.",
  kindFromMatched: "They come from {sources}, matched on their {idField}.",
  source: "{key}",
  sourceInFile: "{key} in file {file}",
  groupedBy: "Group them by {groups}.",
  groupedByPath: "Group them by {groups}, and by {path} as a path.",
  groupedByPathOnly: "Group them by {path} as a path.",
  relation: "{relation}: {pairs}.",
  relationMore: "{relation}: {pairs}, and {count} more.",
  pair: "{from} {meaning} {to}",
} as const;
