import type { CorpusEmbedding } from "../adapters/ready/corpus";

/** One markdown file of a vault, as whoever read the folder hands it over. */
export interface VaultFile {
  /** Vault-relative, forward slashes, with the extension: "wayfinder/map.md". */
  path: string;
  text: string;
  /** Epoch ms. A node property; the embedding cache keys on the note's text, not on this. */
  modified: number;
  /** Epoch ms of creation, when the reader knows it. A frontmatter `created` wins. */
  created?: number;
  size: number;
}

/**
 * One file of a vault that is not a note (an image, a PDF, a JSON export), as whoever read the folder
 * hands it over. Its bytes are never read: the vault gets a node that says the file is there.
 */
export interface VaultEntry {
  /** Vault-relative, forward slashes, with the extension: "assets/diagram.png". */
  path: string;
  size: number;
  /** Epoch ms. */
  modified: number;
}

export type VaultRelation =
  | "contains"
  | "links_to"
  | "links_to_block"
  | "up"
  | "related"
  | "property"
  | "embeds"
  | "refers_to"
  | "blocked_by"
  | "tagged"
  | "on_canvas"
  | "canvas_edge"
  | "bookmarked";

/** A note, a folder, a tag, a plain file, a Canvas file or one of its cards, or a bookmark group. Flat, because a node-link Mapping reads fields, not nested objects. */
export interface VaultNode {
  /** Header and frontmatter keys, snake_cased, spread flat. See the spec's §8. */
  [key: string]: unknown;
  /** The node id: a note's, folder's, file's or Canvas file's vault-relative path, `<canvas path>#<card id>` for a card, `bookmarks:<group path>` for a bookmark group, or `tag:<name>`. */
  path: string;
  label: string;
  kind: string;
  /** Its top-level folder; "" at the vault root. */
  group: string;
  words?: number;
  modified?: number;
}

export interface VaultLink {
  source: string;
  target: string;
  relation: VaultRelation;
  /** `links_to_block`: the first block id seen, without `#^` (R22). */
  block?: string;
  /** A short name for the link, for relations that have one (a Canvas edge's label). */
  label?: string;
}

export interface VaultHeader {
  name: string;
  format: "vault";
  /** Readable, parsed notes only; unreadable and skipped are listed apart. */
  notes: number;
  /** Files that are not notes, each a `file` node. Absent when there are none. */
  files?: number;
  /** Paths of notes that could not be read. Named in the pane before the import. */
  skipped?: string[];
}

export interface VaultBundle {
  vault: VaultHeader;
  nodes: VaultNode[];
  links: VaultLink[];
  /** Top-level, which is what the generalised `embeddingOf` reads. Absent when nothing embedded. */
  embedding?: CorpusEmbedding;
}
