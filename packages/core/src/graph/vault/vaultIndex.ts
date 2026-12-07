/**
 * Obsidian's index of a vault as plain data: what the Obsidian plugin reads from `metadataCache`
 * and hands the app through the host port (the plugin spec's §7). No Obsidian types: the app and
 * core never import `obsidian`.
 */

export interface IndexedRef {
  kind: "link" | "embed";
  /** The vault path Obsidian resolved it to (`getFirstLinkpathDest`). Unresolved refs are left out. */
  target: string;
  /** What followed `#`, with it: "#Heading" or "#^block". Absent for a plain link. */
  subpath?: string;
  /**
   * For a link written in a property (`frontmatterLinks`): the property's key as Obsidian gives it,
   * `map` or `blocked_by.0` for a list item. Absent for a link in the body. A `blocked_by` link is read
   * from the field as a `blocked_by` edge, so it is not also a `links_to`.
   */
  key?: string;
}

export interface IndexedNote {
  /** Vault-relative, forward slashes, with the extension: "wayfinder/map.md". */
  path: string;
  /** The note's text, for what Obsidian does not index: header lines, `#NNN`, the label, the words. */
  text: string;
  /** Epoch ms. */
  modified: number;
  /** Epoch ms of the file's creation (ctime). A frontmatter `created` wins. */
  created?: number;
  size: number;
  /**
   * The note's `frontmatterLinks` (as "link"), then its `links` and `embeds`, each resolved by Obsidian.
   * The properties come first, as they come before the body in the file: the first block id seen per
   * note is the one kept, and `readVault` reads them in that order.
   */
  refs: IndexedRef[];
  /** `getAllTags(cache)`, inline and frontmatter tags, with their leading "#" as Obsidian returns them. A bare name is accepted too. */
  tags: string[];
  /** `CachedMetadata.frontmatter`, as Obsidian parsed it. Absent when the note has none. */
  frontmatter?: Record<string, unknown>;
}

/** One Canvas file (`.canvas`, JSON), by its text: `readCanvas` reads it, as for `readVault`. */
export interface IndexedCanvas {
  /** Vault-relative, forward slashes, with the extension: "boards/plan.canvas". */
  path: string;
  text: string;
  /** Epoch ms. */
  modified: number;
  size: number;
}

export interface VaultIndexSnapshot {
  name: string;
  notes: IndexedNote[];
  /** Obsidian's metadata cache does not index Canvas files: the plugin hands their text over. Absent when there are none. */
  canvases?: IndexedCanvas[];
  /**
   * The text of `<configDir>/bookmarks.json`, Obsidian's core Bookmarks, which no cache holds. Absent when the vault has none.
   * Bookmarks raise no vault event: they are read again on the next re-read or view open.
   */
  bookmarks?: string;
  /** Property names whose links are `up` links (default `up`) and `related` links (default `related`); the plugin's settings. */
  upKeys?: string[];
  relatedKeys?: string[];
}
