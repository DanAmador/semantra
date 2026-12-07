/**
 * The words of a note, for the lexical half of a search (ticket 054): BM25 over each note's embeddable
 * text, which `scoreSearch` fuses with the cosine. The CLI and the Scene build the term index from the
 * text each already reads to embed, and never store it, so `.semantra/` holds no prose (ticket 026).
 *
 * The tokenizer, the stopwords, the stemmer and k1 and b are the ones ticket 052 measured, fixed before
 * its first run and never tuned. English only: a word outside a to z and 0 to 9 after NFKD gives no term,
 * and its note ranks by the cosine alone. Nothing here may import the recipe: the app bundle must not
 * carry onnxruntime's name.
 *
 * ponytail: Maps of Maps, about 18 KB a note (12.5 MB for 684 notes). Past about 5,000 notes, a term
 * table with typed arrays per note (4 MB for the same vault).
 */

const STOPWORDS: ReadonlySet<string> = new Set(
  "a an and are as at be been but by can could did do does for from had has have how i if in into is it its of on or so than that the their then there these they this to was we were what when where which who whom why will with would you your not no".split(
    " ",
  ),
);

/** A light stemmer: a plural, -ed, -ing, then a final -e, so "resolves", "resolved" and "resolve" meet. */
const stem = (word: string): string => {
  let stemmed = word;
  if (stemmed.length > 4 && stemmed.endsWith("ies")) stemmed = `${stemmed.slice(0, -3)}y`;
  else if (stemmed.length > 5 && stemmed.endsWith("ing")) stemmed = stemmed.slice(0, -3);
  else if (stemmed.length > 4 && stemmed.endsWith("ed")) stemmed = stemmed.slice(0, -2);
  else if (stemmed.length > 3 && stemmed.endsWith("s") && !stemmed.endsWith("ss")) stemmed = stemmed.slice(0, -1);
  if (stemmed.length > 3 && stemmed.endsWith("e")) stemmed = stemmed.slice(0, -1);
  return stemmed;
};

/** The words of a text as BM25 counts them: lower case, accents off, split on anything not a letter or digit, stopwords out, stemmed. */
export const wordsOf = (text: string): string[] =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "" && !STOPWORDS.has(word))
    .map(stem);

/** One text's words: how many, and how often each. A fact about a text, so a reader may keep it by the text's digest. */
export interface TermDoc {
  length: number;
  counts: ReadonlyMap<string, number>;
}

export const termDoc = (text: string): TermDoc => {
  const words = wordsOf(text);
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return { length: words.length, counts };
};

/** The docs a search ranks, by id, with how many docs hold each word (`df`), the number of docs and their mean length. */
export interface TermIndex {
  docs: ReadonlyMap<string, TermDoc>;
  df: ReadonlyMap<string, number>;
  n: number;
  avgLength: number;
}

/** The index over these docs. A caller passes the notes it ranks (the ones with a vector), so the CLI and the Scene count the same set. */
export const termIndex = (docs: Iterable<readonly [id: string, doc: TermDoc]>): TermIndex => {
  const byId = new Map(docs);
  const df = new Map<string, number>();
  let total = 0;
  for (const doc of byId.values()) {
    total += doc.length;
    for (const word of doc.counts.keys()) df.set(word, (df.get(word) ?? 0) + 1);
  }
  return { docs: byId, df, n: byId.size, avgLength: total / (byId.size || 1) };
};

const K1 = 1.2;
const B = 0.75;

/** BM25 of each doc for the query's words, each distinct word counted once. Only docs scoring above 0 are in the map. */
export const bm25 = (index: TermIndex, queryText: string): Map<string, number> => {
  const words = [...new Set(wordsOf(queryText))];
  const scores = new Map<string, number>();
  if (words.length === 0 || index.n === 0) return scores;
  const idf = new Map(
    words.map((word) => {
      const holding = index.df.get(word) ?? 0;
      return [word, Math.log(1 + (index.n - holding + 0.5) / (holding + 0.5))] as const;
    }),
  );
  for (const [id, doc] of index.docs) {
    let score = 0;
    for (const word of words) {
      const count = doc.counts.get(word);
      if (!count) continue;
      score += (idf.get(word)! * count * (K1 + 1)) / (count + K1 * (1 - B + (B * doc.length) / (index.avgLength || 1)));
    }
    if (score > 0) scores.set(id, score);
  }
  return scores;
};
