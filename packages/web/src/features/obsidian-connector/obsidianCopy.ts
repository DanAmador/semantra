import type { VaultSynced } from "./vaultSync";

import { fillPlural, type PluralMessage } from "@/features/datasets/drawer/datasetsCopy";

/**
 * The Obsidian Connector's words: its pane in the Connector library. Each sentence is one message
 * with named slots (`fillMessage`, `fillPlural`), so nothing is glued together in code. No em
 * dashes: the owner reads them as an AI tell.
 *
 * What these words promise is what the code does:
 * - "Pick the vault again" on a Dataset refreshes THAT Dataset: the pick goes `into` it
 *   (`bringInVault`), so a moved or forgotten vault never becomes a second Dataset. The top
 *   "Pick your vault" is never for a Dataset; it brings a vault in, or re-reads the one whose
 *   remembered folder it is.
 * - A failed Refresh never touches the Dataset (`refreshVault` rejects before it replaces), and
 *   the words say so rather than leave it in doubt.
 * - Nothing claims the notes never leave the computer: a signed-in Save keeps every imported
 *   Dataset's files in the cloud, a vault's included.
 */
export const OBSIDIAN_COPY = {
  /** At the top: what happens to the folder, and what never does. */
  lead: "Pick the folder of your Obsidian vault. Its notes are read in this browser, and the vault is never written to.",
  pick: "Pick your vault",
  /** On a Dataset: a pick that refreshes that Dataset from the folder chosen. */
  pickAgain: "Pick the vault again",
  pickAgainLabel: "Pick the vault again to refresh {name}",
  /** Where the browser has no folder handles (Safari, Firefox): each row offers `pickAgain` instead. */
  cannotKeep: "This browser cannot keep a folder, so there is no Refresh. Picking a vault again from its row refreshes it.",

  /** While a run goes: reading first, then the embed pass's own count. */
  reading: "Reading the vault…",
  readingAgain: "Reading {name} again…",
  embedding: {
    one: "Working out what 1 note is about. {done} of 1.",
    other: "Working out what {count} notes are about. {done} of {count}.",
  },

  /** The toasts, naming the vault. */
  broughtIn: "{name} is in the Scene",
  refreshed: "{name} is up to date",

  /**
   * What was found, in the pane: `found` with `notes` and `links` filled in. A folder that lists files says so
   * (`foundWithFiles`), and one with files and no notes says that, not that it has 0 notes (`foundOnlyFiles`).
   */
  found: "{name} has {notes} and {links}.",
  foundWithFiles: "{name} has {notes}, {links} and {files}.",
  foundOnlyFiles: "{name} has {files} and no notes.",
  notes: { one: "1 note", other: "{count} notes" },
  links: { one: "1 link", other: "{count} links" },
  files: { one: "1 file", other: "{count} files" },
  noMeaning:
    "What the notes are about could not be worked out, so Similar is not offered. The notes, links and folders are all there.",
  /** `names` is the first few, or `unreadableMore` when there are more than that. Folders end in "/". */
  unreadable: {
    one: "Could not read this file or folder: {names}.",
    other: "Could not read these files or folders: {names}.",
  },
  unreadableMore: { one: "{names} and 1 more", other: "{names} and {count} more" },
  /** Files past the cap of 10,000 that were left out of a folder walk. */
  cut: {
    one: "1 more file was left out: a folder this size is cut at 10,000.",
    other: "{count} more files were left out: a folder this size is cut at 10,000.",
  },
  /** Folders and files that are not notes the folder's root `.gitignore` left out (a note never is). */
  ignored: {
    one: "1 folder or file was left out by the folder's .gitignore.",
    other: "{count} folders and files were left out by the folder's .gitignore.",
  },
  /** A pick whose folder could not be kept (`lost: "folder"`). */
  notKept:
    "This vault could not be remembered on this computer. Refresh will ask you to pick it again, and that pick refreshes it.",
  /** A run whose vectors could not be kept (`lost: "meaning"`): the folder is still remembered. */
  vectorsNotKept:
    "What the notes are about could not be saved on this computer, so the next Refresh works it out again.",

  /** Refresh, when it cannot read the folder it remembers. */
  notRemembered: "{name} is not remembered on this computer. Pick the vault again to refresh it.",
  /** An instruction, not a failure: shown as a status line in the normal colour. */
  needsPermission: "Allow reading the folder to refresh {name}. Press Refresh again to be asked.",
  /** Under a failed Refresh, or a failed pick for a Dataset, beside `pickAgain`. */
  stays: "{name} stays in the Scene as it was. Pick the vault again to refresh it from the folder you choose.",

  /** A folder picked a moment ago that cannot be listed: not "moved", since it was just picked. */
  pickedUnreadable: "{name} could not be read. Check that this browser may open it, then pick it again.",
  /** The same, for a folder dropped a moment ago whose root the browser would not list. */
  droppedUnreadable: "{name} could not be read. Check that this browser may open it, then drop it again.",
  thatFolder: "That folder",
  failed: "The vault could not be read.",
  failedBecause: "The vault could not be read. {reason}",
  /**
   * Any other failure of a run for a Dataset (a Refresh, or a pick for it). Not "could not be read":
   * the read may have worked and the import failed. With `staysAsItWas` after it.
   */
  refreshFailed: "The vault could not be refreshed.",
  refreshFailedBecause: "The vault could not be refreshed. {reason}",
  staysAsItWas: "{name} stays in the Scene as it was.",

  /**
   * Expand on a file node, which opens the file as its own Dataset under it: when this session no longer
   * has the file and no folder is remembered to read it from (a reload forgets what a drop or a plain pick
   * gave), and when its folder needs reading allowed again (an instruction, not a failure).
   */
  openNoSource: "Drop or pick the folder again to read this file.",
  openNeedsPermission: "Allow reading the folder to open {name}. Choose Expand again to be asked.",

  /** The Obsidian Datasets of this session, each refreshed from here. */
  inScene: "From Obsidian in this Scene",
  refresh: "Refresh",
  refreshLabel: "Refresh {name}",
} as const satisfies Record<string, string | PluralMessage>;

/** How many unreadable paths are named before the rest are counted ("and 7 more"). */
const UNREADABLE_SHOWN = 5;

/** The unreadable paths as one line: the first few by name, the rest counted. */
const unreadableLine = (unreadable: readonly string[]): string => {
  const shown = unreadable.slice(0, UNREADABLE_SHOWN).join(", ");
  const more = unreadable.length - UNREADABLE_SHOWN;
  const names = more > 0 ? fillPlural(OBSIDIAN_COPY.unreadableMore, more, { names: shown }) : shown;
  return fillPlural(OBSIDIAN_COPY.unreadable, unreadable.length, { names });
};

/**
 * What a finished read could not read, left out, or could not keep, each as its sentence, `null` where there is
 * nothing to say. One place for the words, so the pane's Found and a dropped folder's note in the import's status
 * (`useGraphImport`) say the same. A failed keep says what it lost: the folder (the next Refresh asks for it) or
 * only the vectors (the next Refresh works the meaning out again).
 */
export const leftOutWords = (
  synced: VaultSynced,
): Record<"unreadable" | "cut" | "ignored" | "kept", string | null> => ({
  unreadable: synced.unreadable.length > 0 ? unreadableLine(synced.unreadable) : null,
  cut: synced.cut > 0 ? fillPlural(OBSIDIAN_COPY.cut, synced.cut) : null,
  ignored: synced.ignored > 0 ? fillPlural(OBSIDIAN_COPY.ignored, synced.ignored) : null,
  kept: synced.kept === "failed" ? (synced.lost === "folder" ? OBSIDIAN_COPY.notKept : OBSIDIAN_COPY.vectorsNotKept) : null,
});

/** The embed pass's count, plural-correct for the notes it has to work out. */
export const embeddingWords = (done: number, total: number): string =>
  fillPlural(OBSIDIAN_COPY.embedding, total, { done: done.toLocaleString("en-US") });
