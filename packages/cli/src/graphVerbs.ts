import type { VaultRelation } from "@semantra/core";

import type { Direction } from "./args";
import { neighboursOf, notesTagged, type Neighbour, type TaggedNote } from "./graph";
import { notePaths, resolveNote } from "./notes";
import { readSnapshot } from "./vault";

/**
 * `semantra links` and `semantra tag`: the vault walked and read into the bundle, and the answer taken from
 * it. Neither touches the index nor the model, so neither writes to the vault and both answer in the time the
 * walk takes.
 */

export interface LinksOutput {
  /** The note, as the path the vault knows it by. */
  note: string;
  vault: string;
  links: Neighbour[];
}

export interface TagOutput {
  tag: string;
  vault: string;
  notes: TaggedNote[];
  nested: string[];
}

export const linksOfNote = async (options: {
  root: string;
  note: string;
  relations: readonly VaultRelation[];
  direction: Direction;
}): Promise<LinksOutput> => {
  const { bundle } = await readSnapshot(options.root);
  // Any node id given exactly is taken too: a folder, a Canvas file, or `tag:x`.
  const note = resolveNote(options.note, notePaths(bundle), new Set(bundle.nodes.map((node) => node.path)));
  return { note, vault: options.root, links: neighboursOf(bundle, note, options) };
};

export const notesWithTag = async (options: { root: string; tag: string; exact: boolean }): Promise<TagOutput> => {
  const { bundle } = await readSnapshot(options.root);
  const { tag, notes, nested } = notesTagged(bundle, options.tag, options);
  return { tag, vault: options.root, notes, nested };
};
