/**
 * The Datasets card and drawer's words (#88, #149). Each sentence is one message with named slots
 * (`{name}`), and a count's plural forms are whole messages, so a translation replaces messages
 * and never has fragments glued together in code. No em dashes.
 */

/** A message's forms by plural category; `other` is always there. */
export type PluralMessage = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };

type Slots = Readonly<Record<string, string | number>>;

export const DATASETS_COPY = {
  heading: "Datasets",
  close: "Close Datasets",
  /** The drawer's two faces (#195): the Datasets in the Scene, and the Connector library. */
  faces: "Datasets in the Scene, or the Connector library",
  faceScene: "In the Scene",
  faceLibrary: "Library",
  empty: "No Datasets yet. Add data below.",
  /** The files opened from a folder's file nodes (065), listed under the folder's row: the list's name. */
  openedUnder: "Opened from {name}",
  rowMeta: { one: "{type} · {count} node", other: "{type} · {count} nodes" },
  /** An imported row: `{read}` says what read it, `{files}` is the whole `fileCount` message. */
  importedRowMeta: { one: "{read} · {files} · {count} node", other: "{read} · {files} · {count} nodes" },
  /** What read an imported Dataset, on its row: a Connector by its name (#191), or one of Your mappings. */
  readWithRow: "Read with {name}",
  /** It was read with one of Your mappings, deleted since (#196). */
  readWithGoneRow: "Its mapping was deleted",
  /** Its Mapping was inferred: no Connector and no mapping fit its shape. */
  readInferred: "Read as the data suggests",
  fileCount: { one: "{count} file", other: "{count} files" },
  /** What a finished import says when the files were a Dataset already and another entry read them again. */
  correctionsDropped: "The corrections made to it before are gone.",
  filesHeading: "Files, stacked",
  filesHint: "Drop a file here to stack it",
  liveDrop: "Drop files onto an imported Dataset",
  stacking: { one: "Stacking \"{file}\"…", other: "Stacking {count} files…" },
  stacked: { one: "Stacked \"{file}\" onto {name}", other: "Stacked {count} files onto {name}" },
  stackFailed: "The files could not be stacked onto {name}.",
  stackWrongType: "Couldn't stack \"{file}\". Only graph files ({extensions}) can be stacked.",
  stackTooBig: "Couldn't stack \"{file}\". It is larger than {size} MB. Try a smaller file.",
  stackUnreadable: "Couldn't stack \"{file}\". The file could not be read.",
  stackNotJson: "Couldn't stack \"{file}\". It is not valid JSON, so it can't be read as a graph.",
  show: "Show {name}",
  hide: "Hide {name}",
  /** A Dataset out of the Scene (093): on its row, named; and in its pane, where the name is the heading's. */
  remove: "Remove {name} from the Scene",
  removeInPane: "Remove from the Scene",
  removeFailed: "Couldn't remove {name} from the Scene.",
  canDo: "What it can do",
  /**
   * What an imported Dataset was read with (#141): a Connector by its name (#191), or one of Your
   * mappings. It sits right over the Dataset's files, so files and reader are read together (#195).
   */
  readWith: "Read with: {name}",
  /** The mapping that read it was one of Your mappings, deleted since (#196): in the reader's place, by the name it had. */
  readWithGone: "Read with a mapping that no longer exists: “{name}”. It stays as it was read.",
  /** Its Mapping was inferred: said in the reader's place, over the files. */
  readInferredFiles: "Read as the data suggests, with no Connector or mapping.",
  /** A Live dataset has no files: the Connector it is fetched through, in the same place. */
  fetchedBy: "Fetched by: {name}",
  /** Opens the library on the Connector or mapping that read the Dataset, or fetches it. */
  seeInLibrary: "See it in the library",
  /** Read the files as the data suggests instead (#145). */
  readFresh: "Read fresh",
  /** An RDF file of classes and properties only (161): said in the reader's place, over the file. */
  readDeclared: "Read as a Blueprint: the file's classes and relations, no nodes yet.",
  /** Beside it: read the file as a graph of its classes instead, as a drop did before. */
  showClasses: "Show the classes as a graph",
  /** A Live dataset with nothing in the Scene yet. */
  liveEmpty: "Nothing fetched yet. Search it from the command palette, or from its entry in the library.",
  /** At the drawer's foot, on the In the Scene face: to the Library face. */
  seeLibrary: "See what can be added",
  /** Beside it: to the Workspace overview page (#204). */
  workspaceOverview: "Workspace overview",
  /** A Dataset's pane (#195), as a landmark: "Engine, in the Scene". */
  paneLabel: "{name}, in the Scene",
  paneEyebrow: "In the Scene",
  /** The pane's close button, and its back control where it replaces the drawer's list (a phone). */
  closePane: "Close {name}",
  /** The pane's scrolling part, which takes the keyboard so it can be scrolled: "About Graphify". */
  paneBody: "About {name}",
  back: "Back to {face}",
  /** The pane's tabs for a Dataset: its shape (the Blueprint map and the sentences). */
  paneTabs: "What to show of {name}",
  tabShape: "Shape",
  /** A Dataset whose shape nothing fit (#195): it was read as the data suggests. */
  unknownLabel: "No mapping fit",
  unknownTitle: "No Connector or mapping fits this shape",
  unknownBody:
    "We read it as best we could: {kinds} and {relations}. Correct its sentences, then save them as your mapping. The next file like this one is then read the same way.",
  unknownKinds: { one: "{count} kind", other: "{count} kinds" },
  unknownRelations: { one: "{count} relation", other: "{count} relations" },
  liveDataset: "{name}, live",
} as const satisfies Record<string, string | PluralMessage>;

/** Fills a message's named slots: `fillMessage("Show {name}", { name: "Engine" })`. An unknown slot stays as written. */
export const fillMessage = (message: string, slots: Slots): string =>
  message.replace(/\{(\w+)\}/g, (slot, name: string) => (name in slots ? String(slots[name]) : slot));

const plurals = new Intl.PluralRules("en-US");

/** Picks the whole message for `count`'s plural form and fills it, `{count}` included. */
export const fillPlural = (message: PluralMessage, count: number, slots: Slots = {}): string =>
  fillMessage(message[plurals.select(count)] ?? message.other, { ...slots, count: count.toLocaleString("en-US") });
