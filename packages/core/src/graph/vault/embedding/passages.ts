import { normalise, parseNote } from "../noteFields";
import type { VaultBundle, VaultFile } from "../vaultBundle";
import { MAX_NOTE_BYTES } from "../walkRules";

/**
 * What a note is embedded as, and how its vectors are written: the pure half of the vault's meaning
 * (CONTEXT.md: Vector index). The browser, the Obsidian plugin and the CLI all embed the same text the
 * same way, so a vector one of them made is the vector any of them would have made. `chunker: 1` and
 * `text: 3` in the recipe (`recipe.ts`) name what is in this file: change a rule here and those numbers
 * change with it, and with them the index file's id.
 */

/**
 * About 200 words is well inside the model's 512-token window (`embed_corpus.py` truncates there
 * too), so a passage is embedded whole. A paragraph longer than this is cut (see `passagesOf`),
 * because a paragraph's tail past the window would otherwise not count towards the note's meaning.
 */
const PASSAGE_WORDS = 200;

/** A note's text in passages of at most about `words` words, split at blank lines. */
export const passagesOf = (text: string, words = PASSAGE_WORDS): string[] => {
  const passages: string[] = [];
  let current: string[] = [];
  let count = 0;
  const flush = () => {
    const passage = current.join("\n\n").trim();
    if (passage.length > 0) passages.push(passage);
    current = [];
    count = 0;
  };
  const add = (paragraph: string, size: number) => {
    if (count > 0 && count + size > words) flush();
    current.push(paragraph);
    count += size;
  };
  for (const paragraph of text.split(/\n\s*\n/)) {
    const trimmed = paragraph.trim();
    if (trimmed.length === 0) continue;
    const tokens = trimmed.split(/\s+/);
    if (tokens.length <= words) {
      add(trimmed, tokens.length);
      continue;
    }
    // One paragraph longer than a passage (a pasted wall of text with no blank line): left whole it
    // would reach the model as a single input it truncates, dropping everything past the window.
    flush();
    for (let start = 0; start < tokens.length; start += words) {
      const slice = tokens.slice(start, start + words);
      add(slice.join(" "), slice.length);
    }
  }
  flush();
  return passages;
};

/** A normalised vector as int8 bytes, base64: what a Corpus embedding and the vector index hold. */
export const encodeInt8 = (vector: Float32Array): string => {
  let binary = "";
  for (const value of vector) {
    const byte = Math.max(-127, Math.min(127, Math.round(value * 127)));
    binary += String.fromCharCode(byte < 0 ? byte + 256 : byte);
  }
  return btoa(binary);
};

/**
 * An int8 base64 vector as floats scaled to length 1, or `null` when it does not hold `dims` bytes
 * (a vector of another model, or a damaged one). The int8 scaling is undone by the norm, so the
 * result is the vector's direction and nothing else.
 */
export const decodeInt8 = (base64: string, dims: number): Float32Array | null => {
  const binary = atob(base64);
  if (binary.length !== dims) return null;
  const vector = new Float32Array(dims);
  let norm = 0;
  for (let index = 0; index < dims; index += 1) {
    const byte = binary.charCodeAt(index);
    const value = byte > 127 ? byte - 256 : byte;
    vector[index] = value;
    norm += value * value;
  }
  norm = Math.sqrt(norm) || 1;
  for (let index = 0; index < dims; index += 1) vector[index]! /= norm;
  return vector;
};

/** The passages' sum, scaled to length 1: the order `embed_corpus.py` does it in. */
export const meanNormalised = (vectors: readonly Float32Array[]): Float32Array => {
  const mean = new Float32Array(vectors[0]!.length);
  for (const vector of vectors) for (let index = 0; index < mean.length; index += 1) mean[index]! += vector[index]!;
  let norm = 0;
  for (const value of mean) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  for (let index = 0; index < mean.length; index += 1) mean[index]! /= norm;
  return mean;
};

/**
 * FNV-1a, 64 bits, over the text's UTF-8 bytes, as 16 lowercase hex digits. Fast and non-cryptographic:
 * it only has to tell one note's text from another's, and it runs over every note on every sync, so a
 * digest would cost more for nothing. The 64-bit product is worked in four 16-bit limbs, since a
 * JavaScript number holds 53 bits exactly and a BigInt per byte is slow over a large vault.
 */
export const fnv1a64 = (text: string): string => {
  let h0 = 0x2325;
  let h1 = 0x8422;
  let h2 = 0x9ce4;
  let h3 = 0xcbf2;
  for (const byte of new TextEncoder().encode(text)) {
    h0 ^= byte;
    // The prime is 2^40 + 0x1b3: each limb times 0x1b3, plus the low two limbs shifted up by 40 bits.
    const t0 = h0 * 0x1b3;
    let t1 = h1 * 0x1b3;
    let t2 = h2 * 0x1b3 + (h0 << 8);
    let t3 = h3 * 0x1b3 + (h1 << 8);
    t1 += t0 >>> 16;
    h0 = t0 & 0xffff;
    t2 += t1 >>> 16;
    h1 = t1 & 0xffff;
    t3 += t2 >>> 16;
    h2 = t2 & 0xffff;
    h3 = t3 & 0xffff;
  }
  return [h3, h2, h1, h0].map((limb) => limb.toString(16).padStart(4, "0")).join("");
};

/**
 * Obsidian's `normalizePath`: forward slashes with no duplicate, leading or trailing ones, non-breaking
 * spaces as spaces, and Unicode NFC. Both writers of the vector index run a path through it before
 * `parseNote`, and only there: a node's id stays the path the vault gave. `noteBasename` splits on `/`
 * only, so without it a Windows path with backslashes or an NFD file name (macOS lists them so) would
 * give a note labelled by its file name another digest on each side.
 */
export const vaultPath = (path: string): string => {
  const slashed = path.replace(/[\\/]+/g, "/").replace(/(^\/+|\/+$)/g, "");
  return (slashed === "" ? "/" : slashed).replace(/\u00A0|\u202F/g, " ").normalize("NFC");
};

/**
 * What is embedded for a note: its label, then its body with the frontmatter, the `Key: value`
 * header lines and the code removed (`parseNote`). The raw file would have every ticket in a
 * tracker open with the same `Status:` / `Type:` block, pulling their vectors towards one point.
 * The label comes first so a note with a title and no body still has something to be about.
 *
 * A `## Comments` section, up to the next heading of level 1 or 2, is left out too (text 3, ticket
 * semantra/agent-cli 255): a tracker note's history of rulings, checks and runs grew to 42% of a vault's
 * ticket words and averaged a long ticket away from its problem. On 30 tickets, leaving it out took a search
 * by the ticket's own title and why from 0.77 to 0.91 MRR, and a comment added later embeds nothing again.
 */
export const embeddableText = (file: Pick<VaultFile, "path" | "text">): string => {
  const parsed = parseNote(vaultPath(file.path), file.text);
  return `${parsed.label}\n\n${parsed.body.replace(COMMENTS, "")}`;
};

/** A `## Comments` section: its heading to the next heading of level 1 or 2, or the end of the text. */
const COMMENTS = /^## Comments[ \t]*$[\s\S]*?(?=^#{1,2} |(?![\s\S]))/gm;

/**
 * The digest a note's vectors are kept under: `fnv1a64` of its embeddable text. An edit to the
 * frontmatter, the header lines or the code, a move to another folder, or a change of line endings
 * keeps it; an edit to the prose or the label changes it, and so does a rename for a note whose label
 * is its file name.
 */
export const noteDigest = (path: string, text: string): string => fnv1a64(embeddableText({ path, text }));

/**
 * The digest of a whole file for a reader that wants to know when ANYTHING in it changed (the
 * extraction layer): `fnv1a64` over the text after the BOM and the line-ending step alone. Raw bytes
 * would make a git checkout with CRLF look like an edit. It must not stand in for `noteDigest`.
 */
export const fileDigest = (text: string): string => fnv1a64(normalise(text));

/** One note as the embed pass takes it: its node id, the exact text embedded, and that text's digest. */
export interface EmbeddableNote {
  path: string;
  text: string;
  digest: string;
}

/**
 * The notes of a bundle that the embed pass works on, parsed once. A note is chosen by being one
 * of the `files` passed whose path is a node of the bundle, never by its kind: a note's own `Type:`
 * names its kind, so a kind says nothing reliable about whether a node is a note. Only the notes every
 * writer can see are taken: markdown files (a Canvas file is JSON, not prose) of at most
 * `MAX_NOTE_BYTES`, so the plugin and the CLI make the same set of texts.
 */
export const embeddableNotes = (bundle: VaultBundle, files: readonly VaultFile[]): EmbeddableNote[] => {
  const nodes = new Set(bundle.nodes.map((node) => node.path));
  return files
    .filter((file) => nodes.has(file.path) && /\.md$/i.test(file.path) && !(file.size > MAX_NOTE_BYTES))
    .map((file) => {
      const text = embeddableText(file);
      return { path: file.path, text, digest: fnv1a64(text) };
    });
};
