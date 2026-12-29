import { termDoc, type TermDoc } from "@semantra/core";

/**
 * The words of each vault note the Scene has read, by the digest of its text (ticket 059): what Similar fuses with
 * the cosine (core's `scoreSearch`). Held in memory only. It is never written to the bundle, IndexedDB, `.semantra/` or
 * a Save: a bag of words is close to the note's text, and a Save uploads the Dataset's file.
 *
 * ponytail: never pruned during a session, and each edited text adds one doc (about 18 KB). Prune it to the latest
 * read's digests if a long session shows it.
 */
const docs = new Map<string, TermDoc>();
/** Each note's digest as last read, by its path: Ask searches notes before any vector names their digests. */
const latest = new Map<string, string>();
let read = 0;

/** Remember a doc for each text not remembered yet. */
export const rememberTermDocs = (notes: readonly { path?: string; text: string; digest: string }[]): void => {
  for (const { path, text, digest } of notes) {
    if (!docs.has(digest)) docs.set(digest, termDoc(text));
    if (path !== undefined) latest.set(path, digest);
  }
  read += 1;
};

/** The doc remembered for a text's digest, or undefined when no read has seen that text. */
export const termDocOf = (digest: string): TermDoc | undefined => docs.get(digest);

/**
 * The doc of the note last read at a vault path. ponytail: two vaults with a note at one path share the
 * later one's words, which can only misplace that note in a search; key by Dataset if it is ever seen.
 */
export const termDocAt = (path: string): TermDoc | undefined => {
  const digest = latest.get(path);
  return digest === undefined ? undefined : docs.get(digest);
};

/** Changes with every read, so an index made from the docs knows it is old. */
export const termDocsRead = (): number => read;
