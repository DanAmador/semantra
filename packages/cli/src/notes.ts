import type { VaultBundle } from "@semantra/core";

/**
 * Naming a note on the command line (`related`, `links`): what a person or an agent types for a note is
 * its path, the path without `.md`, or its file name alone, and the vault says which note that is. A name
 * that is unknown, or that names several notes, is a mistake in the command line (exit 2) with the notes
 * it might have meant beside it, so the next call can be right.
 */

/** The most notes a naming error lists. */
export const MAX_CANDIDATES = 10;

export class NoteNameError extends Error {
  constructor(
    message: string,
    /** Vault paths, at most `MAX_CANDIDATES`. */
    readonly candidates: string[],
  ) {
    super(message);
    this.name = "NoteNameError";
  }
}

const withoutMd = (path: string): string => path.replace(/\.md$/i, "");

/** A path's file name, without its folders or its `.md`. */
const fileName = (path: string): string => withoutMd(path.slice(path.lastIndexOf("/") + 1));

/** Shortest first, then in character-code order: the same list on every machine. */
const byLengthThenCode = (a: string, b: string): number => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);

/** The notes of the bundle: markdown files that are nodes. A folder or a tag is a node too, and not one of these. */
export const notePaths = (bundle: VaultBundle): string[] =>
  bundle.nodes.filter((node) => /\.md$/i.test(node.path) && node.kind !== "folder" && node.kind !== "tag").map((node) => node.path);

/**
 * The note `name` means, in this order: the exact path (or, with `also`, any other node id given
 * exactly: a folder, a Canvas file, a `tag:` id), the path without `.md`, and a file name alone, which
 * is matched without regard to case and must belong to one note. Throws `NoteNameError` when it
 * belongs to none or to several.
 */
export const resolveNote = (name: string, paths: readonly string[], also: ReadonlySet<string> = new Set()): string => {
  // The name exactly as typed first, before it is tidied: a file name may begin or end in a space.
  if (paths.includes(name) || also.has(name)) return name;
  const given = name.trim();
  if (paths.includes(given) || also.has(given)) return given;
  const unextended = paths.filter((path) => withoutMd(path) === given);
  if (unextended.length === 1) return unextended[0]!;
  const wanted = withoutMd(given).toLowerCase();
  const named = paths.filter((path) => fileName(path).toLowerCase() === wanted);
  if (named.length === 1) return named[0]!;
  const matches = (named.length > 1 ? named : unextended).sort(byLengthThenCode);
  if (matches.length > 1) {
    const listed = matches.slice(0, MAX_CANDIDATES);
    throw new NoteNameError(
      `"${given}" names ${matches.length} notes. Give the path of one${matches.length > listed.length ? ` (the first ${listed.length} are listed)` : ""}.`,
      listed,
    );
  }
  // Unknown: the notes that hold every word of it, in their path, are the likeliest meant.
  const words = given.toLowerCase().split(/\s+/).filter((word) => word !== "");
  const near = words.length === 0 ? [] : paths.filter((path) => words.every((word) => path.toLowerCase().includes(word))).sort(byLengthThenCode);
  throw new NoteNameError(
    near.length > 0 ? `No note is named "${given}". These notes have those words in their path.` : `No note is named "${given}" in this vault.`,
    near.slice(0, MAX_CANDIDATES),
  );
};
