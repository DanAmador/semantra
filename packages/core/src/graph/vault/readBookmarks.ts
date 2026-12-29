// packages/core/src/graph/vault/readBookmarks.ts
import { foldersOfPaths, type AssembledMore } from "./assembleVault";
import type { VaultFile, VaultLink, VaultNode } from "./vaultBundle";

/**
 * Obsidian's core Bookmarks (`bookmarks.json` in its settings folder) in the bundle (plugin spec §12): one node
 * `bookmarks:` labelled "Bookmarks", a node per bookmark group that holds at least one bookmarked note
 * or folder of the vault, and `bookmarked` from each group (or the Bookmarks node) to what it holds.
 * A heading or block bookmark (a file bookmark with a `subpath`) is kept as a bookmark of its note.
 * Searches, graphs and web links have no node here and are left out; so is a bookmark of a file or
 * folder the vault does not hold, so no link dangles. Pure; throws on text that is not JSON, which
 * the producers name as skipped.
 */
export const BOOKMARKS_ROOT = "bookmarks:";

/** The file Obsidian keeps the bookmarks in, inside its settings folder; the one dotfolder file a producer reads. */
export const BOOKMARKS_NAME = "bookmarks.json";

const BOOKMARKS_PATH = /^\.[^/]+\/bookmarks\.json$/;

/** Whether a vault-relative path is the bookmarks file: in a hidden folder at the root, whatever that folder is named. */
export const isBookmarksPath = (path: string): boolean => BOOKMARKS_PATH.test(path);

/**
 * The bookmarks file among a vault's files. A vault can have two settings folders (one for the desktop,
 * one for the phone): the one changed last is the one in use, and of two alike the first by name.
 */
export const bookmarksFileOf = (files: readonly VaultFile[]): VaultFile | undefined =>
  files
    .filter((file) => isBookmarksPath(file.path))
    .sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0) || (a.path < b.path ? -1 : 1))[0];

interface BookmarkItem {
  type?: unknown;
  path?: unknown;
  title?: unknown;
  items?: unknown;
}

export const readBookmarks = (
  text: string,
  known: { notes: ReadonlySet<string>; folders: ReadonlySet<string> },
): { nodes: VaultNode[]; links: VaultLink[] } => {
  const json = JSON.parse(text) as { items?: unknown } | null;
  // JSON that is no object (a bare number, null) is no bookmarks file.
  if (typeof json !== "object" || json === null) throw new Error("Not a bookmarks file.");
  const nodes: VaultNode[] = [];
  const links: VaultLink[] = [];
  // Two groups of one title are one node, so a node is made once however many groups name it.
  const made = new Set<string>();

  const walk = (items: unknown, groupId: string, ensureGroup: () => void) => {
    if (!Array.isArray(items)) return;
    for (const item of items as (BookmarkItem | null)[]) {
      if (typeof item !== "object" || item === null) continue;
      if (item.type === "group" && typeof item.title === "string" && item.title.trim()) {
        const title = item.title.trim();
        const id = groupId === BOOKMARKS_ROOT ? `${BOOKMARKS_ROOT}${title}` : `${groupId}/${title}`;
        walk(item.items, id, () => {
          ensureGroup();
          if (made.has(id)) return;
          made.add(id);
          nodes.push({ path: id, label: title, kind: "bookmark_group", group: "" });
          links.push({ source: groupId, target: id, relation: "bookmarked" });
        });
        continue;
      }
      const path = typeof item.path === "string" ? item.path : null;
      const isKnown = path !== null && ((item.type === "file" && known.notes.has(path)) || (item.type === "folder" && known.folders.has(path)));
      if (!isKnown) continue;
      ensureGroup();
      links.push({ source: groupId, target: path, relation: "bookmarked" });
    }
  };

  walk(json.items, BOOKMARKS_ROOT, () => {
    if (made.has(BOOKMARKS_ROOT)) return;
    made.add(BOOKMARKS_ROOT);
    nodes.push({ path: BOOKMARKS_ROOT, label: "Bookmarks", kind: "bookmark_group", group: "" });
  });
  return { nodes, links };
};

/**
 * The bookmarks file a producer holds, as what `assembleVault` takes beyond notes, to join Canvas's.
 * `notes` are the paths of everything the bundle has as a file node (readable notes, readable Canvas
 * files); the folders are those the bundle makes. A file that is not JSON is named in `skipped`, as
 * an unreadable note is, by its `path`, and read no further. No file, no change.
 */
export const readBookmarksInto = (
  text: string | undefined,
  notes: readonly string[],
  skipped: string[],
  more: AssembledMore,
  path: string = BOOKMARKS_NAME,
): AssembledMore => {
  if (text === undefined) return more;
  try {
    const read = readBookmarks(text, { notes: new Set(notes), folders: foldersOfPaths(notes) });
    return { ...more, nodes: [...(more.nodes ?? []), ...read.nodes], links: [...(more.links ?? []), ...read.links] };
  } catch {
    skipped.push(path);
    return more;
  }
};
