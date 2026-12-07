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

/** Remember a doc for each text not remembered yet. */
export const rememberTermDocs = (notes: readonly { text: string; digest: string }[]): void => {
  for (const { text, digest } of notes) if (!docs.has(digest)) docs.set(digest, termDoc(text));
};

/** The doc remembered for a text's digest, or undefined when no read has seen that text. */
export const termDocOf = (digest: string): TermDoc | undefined => docs.get(digest);
