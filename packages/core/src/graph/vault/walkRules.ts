/**
 * What a vault walk reads and what it leaves, in one place so the browser's handle walk, the plain
 * folder pick and the CLI's `node:fs` walk can never disagree about what a vault holds (a vault read
 * every way must come out the same). Pure: no IO, so every reader imports it.
 */

/**
 * Files Obsidian's settings folder holds. A person can rename that folder, and the browser and the
 * command line have no Obsidian to ask for its name, so they know it by what is in it.
 */
export const CONFIG_FOLDER_FILES: readonly string[] = ["app.json", "appearance.json", "core-plugins.json"];

/**
 * Folders that hold no notes. Every dotfolder is skipped as well, Obsidian's settings
 * folder among them; the one file read out of a dotfolder is Obsidian's bookmarks (`isBookmarksPath`).
 */
export const SKIPPED_FOLDERS: ReadonlySet<string> = new Set([".trash", "node_modules"]);

/**
 * How many folders deep a walk goes. No real vault nests this far; a symlink that loops back on
 * itself would otherwise recurse until the reader gave up. A folder cut off here is reported as
 * unreadable, so the cut is never silent.
 */
export const MAX_DEPTH = 40;

/**
 * The largest note read, in bytes. A vault's notes are a few KB; a file past this is a paste or an
 * export, and reading, parsing and embedding it would hold the reader for a long time for one dot in
 * the graph. It is named as unreadable instead, so the cut is never silent.
 */
export const MAX_NOTE_BYTES = 2 * 1024 * 1024;

/** A folder is skipped when it is hidden or is one that never holds notes. */
export const skipsFolder = (name: string): boolean => name.startsWith(".") || SKIPPED_FOLDERS.has(name);

/**
 * What a walk READS: the notes. Files that are not notes reach `readVault` as `VaultEntry`s from the
 * web's folder walks, which keep them apart; the CLI's and the plugin's walks stay notes-only (ticket 068).
 *
 * A file is read only when it is a visible `.md` note or a `.canvas` file (Obsidian's Canvas, which the bundle holds as a node with its cards).
 */
export const isNoteFile = (name: string): boolean => !name.startsWith(".") && /\.(md|canvas)$/i.test(name);
