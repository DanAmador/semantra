
import { parsePredicateClauses } from "./predicate";
import type { QueryTextDiagnostic } from "./queryTextTypes";
import { editDistance } from "./resolveSource";
import { GROUPING_LEAD_RE, isGroupingCommandShaped } from "./structuralVerbs";

import {
  all,
  byKind,
  derive,
  filter,
  type Effector,
  type Source,
} from "@/entities/query/model/derivedQuery";
import {
  GROUPING_ALGORITHMS,
  GROUPING_ALGORITHM_ALIASES,
  graphFactOf,
  groupingAlgorithmAvailable,
  groupingAlgorithmNamed,
  groupingAlgorithmWord,
  isBandCount,
  keyBands,
  MAX_BANDS,
  MIN_BANDS,
  withKeyBands,
  type GroupingBands,
  type GroupingFactEntry,
  type GroupingKey,
  type GroupingKeyVocabulary,
  type GroupingNumber,
  type GroupingSpec,
} from "@/entities/query/model/grouping";
import type { TimelineUnit } from "@/entities/query/model/orderSteps";

/**
 * The `group by` grammar (#105, #123): `group [<scope>] by <key> [then <key> ...]`.
 *
 * Three steps, kept apart so each is testable on its own:
 * 1. {@link parseGroupingText} reads the syntax: an optional `[...]` scope, `by`, and the key
 *    words split on `then`. It knows no data, but the names of several words that are one key
 *    (the Graph facts', `number of links`, #216).
 * 2. {@link resolveGroupingKeyWord} turns one word into a key against the current data's
 *    vocabulary (`GroupingKeyVocabulary`), reporting how sure it is.
 * 3. {@link printGrouping} prints a spec back as canonical text, the inverse of 1 and 2.
 *
 * A number splits into Bands with a phrase after its word (#211): `size in 4 bands`, `size in 4
 * equal-count bands`.
 * An ordered field's steps are Groups with `in steps`, and `in steps by month` fixes the calendar
 * unit: `created in steps then communities`.
 * Equal width is the default and prints as plain `bands`; `equal-width bands` reads the same.
 */

// The verb tests live with the other verbs (`structuralVerbs.ts`) so `isCommandShaped` can
// read them without an import cycle; re-exported here for the grammar's own callers.
export { isGroupingCommandShaped };

const BY_RE = /^by(?=\s|$)/i;

export interface GroupingTextParse {
  /** The scope in front of `by`, when one was written and reads as conditions. */
  scope?: Source;
  /** Whether `by` follows the verb (and scope). */
  hasBy: boolean;
  /** Text after `group` (and the scope) when no `by` follows yet, for completing it. */
  tail: string;
  /** Key words as typed, outermost first; `""` marks a key not named yet. */
  keyWords: string[];
  /**
   * Each key's Bands as written after its word (`in 4 bands`), by the same index as `keyWords`;
   * absent when no key names any, null for a key that names none.
   */
  keyBands?: (GroupingBands | null)[];
  /**
   * Each key's steps as written after its word (`created in steps`, `in steps by month`), by the
   * same index as `keyWords`; absent when no key names any, null for a key that names none.
   */
  keySteps?: ({ unit?: TimelineUnit } | null)[];
  /**
   * Whether each key's word was written in quotes, by the same index as `keyWords`; absent when none
   * was. A quoted word is a field's (or a relation's) name, never the grammar's own word for a key.
   */
  keyQuoted?: boolean[];
  /** Plain-word problems. Any error means the text can't run as written. */
  diagnostics: QueryTextDiagnostic[];
}

const error = (message: string): QueryTextDiagnostic => ({ severity: "error", message });

const MESSAGES = {
  addBy: 'Add "by" and a key, like group by folder.',
  keyAfterBy: 'Name a key after "by", like folder or communities.',
  keyAfterThen: 'Name a key after "then".',
  closeScope: 'Close the scope with "]".',
  emptyScope: "Put a condition in the scope, like [kind = code].",
  badScope: "Write the scope as a condition, like [kind = code].",
  oneWordPerKey: 'Put "then" between keys, like group by folder then communities.',
  bandsShape: 'Write Bands after the number, like size in 4 bands.',
  stepsShape: 'Write steps after the field, like created in steps or created in steps by month.',
  bandCount: `Split a number into ${MIN_BANDS} to ${MAX_BANDS} Bands.`,
} as const;

/** `in 4 bands`, `in 4 equal-count bands`, `in 4 equal-width bands` (the default, said out loud). */
const BAND_METHOD_WORDS: Readonly<Record<string, GroupingBands["method"]>> = {
  "equal-width": "equal-width",
  "equal-count": "equal-counts",
  "equal-counts": "equal-counts",
};

const STEP_UNITS: readonly TimelineUnit[] = ["year", "month", "week", "day"];

/** `in steps`, `in steps by month`: null when the tokens are not a steps phrase, else its unit (or a message). */
const readStepsPhrase = (tokens: readonly KeyToken[]): { steps: { unit?: TimelineUnit }; problem: null } | { steps: null; problem: string } | null => {
  const words = tokens.map((token) => (token.quoted ? "\u0000" : token.text.toLowerCase()));
  if (words[0] !== "in" || words[1] !== "steps") return null;
  if (words.length === 2) return { steps: {}, problem: null };
  const unit = STEP_UNITS.find((candidate) => candidate === words[3]);
  return words.length === 4 && words[2] === "by" && unit ? { steps: { unit }, problem: null } : { steps: null, problem: MESSAGES.stepsShape };
};

/**
 * A key's Bands phrase from its tokens after the word: null when there is none, a message when
 * it is there but not whole (`in 4`, `in many bands`, `in 12 bands`).
 */
const readBandsPhrase = (tokens: readonly KeyToken[]): { bands: GroupingBands | null; problem: string | null } => {
  if (tokens.length === 0) return { bands: null, problem: null };
  const words = tokens.map((token) => (token.quoted ? "\u0000" : token.text.toLowerCase()));
  if (words[0] !== "in") return { bands: null, problem: MESSAGES.oneWordPerKey };
  const bandWord = words.at(-1);
  const method = words.length === 4 ? BAND_METHOD_WORDS[words[2]!] : undefined;
  if ((words.length !== 3 && words.length !== 4) || (bandWord !== "bands" && bandWord !== "band") || (words.length === 4 && !method)) {
    return { bands: null, problem: MESSAGES.bandsShape };
  }
  const count = Number(words[1]);
  if (!/^\d+$/.test(words[1]!)) return { bands: null, problem: MESSAGES.bandsShape };
  if (!isBandCount(count)) return { bands: null, problem: MESSAGES.bandCount };
  return { bands: { count, ...(method === "equal-counts" ? { method } : {}) }, problem: null };
};

/**
 * Scope conditions as a Source. `kind` is the node's kind, as everywhere else in the grammar
 * (`kind:code`), so the first `kind = X` becomes the base set; any other condition narrows it.
 */
export const scopeFromConditions = (effectors: readonly Effector[]): Source => {
  let base: Source = all();
  const narrowing: Effector[] = [];
  for (const effector of effectors) {
    if (effector.kind === "filter" && effector.attr.toLowerCase() === "kind") {
      if (base.kind === "all" && effector.op === "=") {
        base = byKind(effector.value);
        continue;
      }
      narrowing.push(filter("type", effector.op, effector.value));
      continue;
    }
    narrowing.push(effector);
  }
  return narrowing.length > 0 ? derive(base, narrowing) : base;
};

interface KeyToken {
  text: string;
  quoted: boolean;
}

const TOKEN_RE = /"([^"]*)"?|(\S+)/g;

/** Key words split on unquoted `then`; each key keeps its tokens so two bare words can be flagged. */
const splitKeys = (text: string): KeyToken[][] => {
  const keys: KeyToken[][] = [[]];
  for (const match of text.matchAll(TOKEN_RE)) {
    const quoted = match[1] !== undefined;
    const tokenText = quoted ? match[1]! : match[2]!;
    if (!quoted && tokenText.toLowerCase() === "then") {
      keys.push([]);
      continue;
    }
    keys[keys.length - 1]!.push({ text: tokenText, quoted });
  }
  return keys;
};

/** What the syntax reads with besides the text. */
export interface GroupingTextOptions {
  /**
   * Names of several words that are one key, unquoted: the Graph facts' (#216, `number of links`).
   * Without them, two bare words are two keys missing a `then`.
   */
  words?: readonly string[];
}

/** How many of a key's tokens are its word: the longest name of several words it starts with, else one. */
const wordLength = (tokens: readonly KeyToken[], words: readonly string[]): number => {
  let longest = 1;
  for (const word of words) {
    const parts = word.toLowerCase().split(" ");
    if (parts.length <= longest || parts.length > tokens.length) continue;
    if (parts.every((part, index) => !tokens[index]!.quoted && tokens[index]!.text.toLowerCase() === part)) longest = parts.length;
  }
  return longest;
};

/** Whether a key's text is the start of a name of several words, still being typed (`number of li`). */
const startsAName = (tokens: readonly KeyToken[], words: readonly string[]): boolean => {
  if (tokens.length < 2 || tokens.some((token) => token.quoted)) return false;
  const typed = tokens.map((token) => token.text.toLowerCase()).join(" ");
  return words.some((word) => word.includes(" ") && word.toLowerCase().startsWith(typed));
};

/** Reads the `group by` syntax; null when the text doesn't lead with the `group` verb. */
export const parseGroupingText = (text: string, options: GroupingTextOptions = {}): GroupingTextParse | null => {
  const words = [...(options.words ?? []), ...QUERY_NAMES_OF_SEVERAL_WORDS];
  const lead = GROUPING_LEAD_RE.exec(text);
  if (!lead) return null;
  const diagnostics: QueryTextDiagnostic[] = [];
  let rest = text.slice(lead[0].length).trimStart();
  let scope: Source | undefined;

  if (rest.startsWith("[")) {
    const close = rest.indexOf("]");
    if (close < 0) {
      return { hasBy: false, tail: "", keyWords: [], diagnostics: [error(MESSAGES.closeScope)] };
    }
    const inner = rest.slice(1, close).trim();
    rest = rest.slice(close + 1).trimStart();
    if (!inner) {
      diagnostics.push(error(MESSAGES.emptyScope));
    } else {
      const parsed = parsePredicateClauses([inner]);
      if (parsed.diagnostics.length > 0 || parsed.effectors.length === 0) {
        diagnostics.push(error(MESSAGES.badScope));
      } else {
        scope = scopeFromConditions(parsed.effectors);
      }
    }
  }

  const by = BY_RE.exec(rest);
  if (!by) {
    return {
      ...(scope ? { scope } : {}),
      hasBy: false,
      tail: rest,
      keyWords: [],
      diagnostics: [...diagnostics, error(MESSAGES.addBy)],
    };
  }

  const keyTokens = splitKeys(rest.slice(by[0].length));
  // A key's Bands phrase (`in 4 bands`) follows its word, one word or a known name of several; the
  // word alone is the key word. The start of a name being typed, as the last key, is no error yet.
  const lengths = keyTokens.map((tokens) => wordLength(tokens, words));
  const phrases = keyTokens.map((tokens, index) => {
    const stepsPhrase = readStepsPhrase(tokens.slice(lengths[index]));
    if (stepsPhrase) return { bands: null, ...stepsPhrase };
    const phrase = readBandsPhrase(tokens.slice(lengths[index]));
    const typing = index === keyTokens.length - 1 && phrase.problem === MESSAGES.oneWordPerKey && startsAName(tokens, words);
    return { steps: null, ...(typing ? { bands: null, problem: null } : phrase) };
  });
  const wordTokens = keyTokens.map((tokens, index) =>
    phrases[index]!.bands || phrases[index]!.steps ? tokens.slice(0, lengths[index]) : tokens
  );
  const keyWords = wordTokens.map((tokens) => tokens.map((token) => token.text).join(" ").trim());
  const quotedKeys = wordTokens.map((tokens) => tokens.some((token) => token.quoted));
  if (keyWords.length === 1 && keyWords[0] === "") {
    diagnostics.push(error(MESSAGES.keyAfterBy));
    return { ...(scope ? { scope } : {}), hasBy: true, tail: "", keyWords: [], diagnostics };
  }
  keyTokens.forEach((tokens, index) => {
    const problem = phrases[index]!.problem;
    if (tokens.length === 0) {
      diagnostics.push(error(index === 0 ? MESSAGES.keyAfterBy : MESSAGES.keyAfterThen));
    } else if (problem !== null) {
      diagnostics.push(error(problem));
    }
  });
  const bandsOfKeys = phrases.map((phrase) => phrase.bands);
  const stepsOfKeys = phrases.map((phrase) => phrase.steps);
  const seen = new Set<string>();
  for (const [index, word] of keyWords.entries()) {
    const normalized = word.toLowerCase();
    if (!normalized) continue;
    // A quoted word and the same word bare are two keys: the field and the grammar's own word.
    const identity = quotedKeys[index] ? `"${normalized}` : normalized;
    if (seen.has(identity)) {
      diagnostics.push(error(`Each key can be used once, and "${normalized}" is there twice.`));
      break;
    }
    seen.add(identity);
  }

  return {
    ...(scope ? { scope } : {}),
    hasBy: true,
    tail: "",
    keyWords,
    ...(bandsOfKeys.some((bands) => bands !== null) ? { keyBands: bandsOfKeys } : {}),
    ...(stepsOfKeys.some((steps) => steps !== null) ? { keySteps: stepsOfKeys } : {}),
    ...(quotedKeys.some(Boolean) ? { keyQuoted: quotedKeys } : {}),
    diagnostics,
  };
};

/** How one typed key word resolved against the data. */
export type GroupingKeyResolution =
  /** The word names this key; it may run on a bare Enter. */
  | { resolution: "exact"; key: GroupingKey }
  /** A partial word or a typo: these keys are offered, and act only once picked. */
  | { resolution: "fuzzy"; options: GroupingKey[] }
  /** The key exists in the grammar but can't run on this data or in this build. */
  | { resolution: "unavailable"; key: GroupingKey; message: string }
  /** Nothing matches. */
  | { resolution: "unknown"; message: string };

const FOLDER_WORDS = new Set(["folder", "folders", "path", "paths", "dir", "dirs", "directory", "directories"]);

/** The words for a Grouping by a person's query lines: `group by queries`, `query lines`, `query`. */
const QUERY_WORDS = new Set(["queries", "query", "query lines", "query line"]);

/** The name of several words that is one key: `query lines`, whatever the data's vocabulary. */
const QUERY_NAMES_OF_SEVERAL_WORDS: readonly string[] = ["query lines", "query line"];

// The algorithms' words are `GROUPING_ALGORITHM_WORDS` (what a line prints: `communities` for
// the stored `louvain`) and their aliases, `louvain` among them; `groupingAlgorithmNamed` reads both.
// `community`, singular, is no alias: it is the Graphify field.

/**
 * Whether the grammar reads a word as a key of its own before any field or relation of that name:
 * folder, the query lines, an algorithm's word or alias, and `then`, which
 * splits keys. Such a name prints quoted and reads back quoted, as the same field (ticket 048).
 */
const isReservedKeyWord = (word: string): boolean => {
  const lower = word.trim().toLowerCase();
  return (
    FOLDER_WORDS.has(lower) ||
    QUERY_WORDS.has(lower) ||
    lower === "then" ||
    groupingAlgorithmNamed(lower) !== undefined
  );
};

/** A field word's other spellings: plural, and `type` for the node's kind. */
const fieldSpellings = (word: string): string[] => {
  const spellings = [word];
  if (word.endsWith("ies")) spellings.push(`${word.slice(0, -3)}y`);
  if (word.endsWith("s")) spellings.push(word.slice(0, -1));
  if (word === "type" || word === "types") spellings.push("kind");
  return spellings;
};

/**
 * A Graph fact's key (#216), its own, never a field's: a number in Bands (4 of equal width), yes or
 * no in two Groups, `yes` and `no`.
 */
export const graphFactKey = (entry: GroupingFactEntry): GroupingKey =>
  entry.kind === "number" ? { kind: "number", number: { of: "fact", fact: entry.fact } } : { kind: "fact", fact: entry.fact };

/**
 * The keys the vocabulary offers, in the order the palette lists them: folder, the category
 * fields, the algorithms this build runs, the Graph facts (#216), then the relations with
 * containment first, then the query lines. With no vocabulary at hand, only the keys every graph
 * can name: folder, the algorithms and the query lines.
 */
export const groupingKeyOptions = (vocabulary: GroupingKeyVocabulary | undefined): GroupingKey[] => {
  const options: GroupingKey[] = [];
  if (!vocabulary || vocabulary.folder) options.push({ kind: "folder" });
  for (const entry of vocabulary?.fields ?? []) options.push({ kind: "field", field: entry.field });
  for (const algorithm of vocabulary?.algorithms ?? GROUPING_ALGORITHMS) {
    if (groupingAlgorithmAvailable(algorithm)) options.push({ kind: "algorithm", algorithm });
  }
  for (const entry of vocabulary?.facts ?? []) options.push(graphFactKey(entry));
  const relations = [...(vocabulary?.relations ?? [])].sort(
    (a, b) => Number(b.containment) - Number(a.containment)
  );
  for (const entry of relations) options.push({ kind: "relation", relation: entry.relation });
  // A person's query lines are there whatever the data holds.
  options.push({ kind: "queries" });
  return options;
};

/** Same edit-ratio floor the kind resolver uses for a real typo (`resolveSource.ts`). */
const TYPO_MAX_EDIT_RATIO = 0.3;

/** How near a typed word is to a key's word, lower is nearer: a start, a typo, or inside; infinity for none. */
const fuzzyScore = (word: string, printed: string): number => {
  const ratio = editDistance(word, printed) / Math.max(word.length, printed.length, 1);
  if (printed.startsWith(word)) return 0;
  if (word.length >= 3 && ratio <= TYPO_MAX_EDIT_RATIO) return 1 + ratio;
  if (word.length >= 3 && printed.includes(word)) return 2;
  return Number.POSITIVE_INFINITY;
};

const listWords = (words: readonly string[]): string =>
  words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;

/**
 * Resolves one key word against the data's vocabulary. With no vocabulary at hand (a parse
 * that has no data, like the Query Explorer composer's warning line) each word is taken at its
 * face value: `folder` and the algorithms by name, anything else as a field. Only a parse
 * with the vocabulary (the palette) checks words against the data. A `quoted` word (the parse's
 * `keyQuoted`) is a field's or a relation's name: it skips the grammar's own words (folder, the
 * query lines, the algorithms), so `"communities"` reaches a field of that name (ticket 048).
 */
export const resolveGroupingKeyWord = (
  rawWord: string,
  vocabulary: GroupingKeyVocabulary | undefined,
  bands?: GroupingBands | null,
  quoted = false,
  steps?: { unit?: TimelineUnit } | null
): GroupingKeyResolution => {
  const word = rawWord.trim().toLowerCase();

  // `created in steps`: the word is a field's, whatever else it spells.
  if (steps) return { resolution: "exact", key: { kind: "order", field: rawWord.trim(), ...(steps.unit ? { unit: steps.unit } : {}) } };

  if (bands) return resolveBandsWord(rawWord, bands, vocabulary, quoted);

  if (!quoted && FOLDER_WORDS.has(word)) {
    const key: GroupingKey = { kind: "folder" };
    return !vocabulary || vocabulary.folder
      ? { resolution: "exact", key }
      : {
          resolution: "unavailable",
          key,
          message: "These nodes have no file paths, so there are no folders to group by.",
        };
  }

  // Resolves before the data's fields, as `folder` does: a field named `query` needs quoting.
  if (!quoted && QUERY_WORDS.has(word)) return { resolution: "exact", key: { kind: "queries" } };

  // Resolves before the data's fields, as `folder` does: `communities` is the algorithm, whatever
  // fields the data has, and `community` stays the field.
  const algorithm = quoted ? undefined : groupingAlgorithmNamed(word);
  if (algorithm) {
    const key: GroupingKey = { kind: "algorithm", algorithm };
    return groupingAlgorithmAvailable(algorithm)
      ? { resolution: "exact", key }
      : { resolution: "unavailable", key, message: `Grouping by ${groupingAlgorithmWord(algorithm)} isn't available yet.` };
  }

  if (!vocabulary) return { resolution: "exact", key: { kind: "field", field: rawWord.trim() } };

  const relation =
    vocabulary.relations.find((entry) => entry.relation.toLowerCase() === word) ??
    (word === "containment" ? vocabulary.relations.find((entry) => entry.containment) : undefined);
  if (relation) return { resolution: "exact", key: { kind: "relation", relation: relation.relation } };

  for (const spelling of fieldSpellings(word)) {
    const field = vocabulary.fields.find((entry) => entry.field.toLowerCase() === spelling);
    if (field) return { resolution: "exact", key: { kind: "field", field: field.field } };
  }

  // A Graph fact (#216), by its own name ("number of links"), after the file's own fields: a
  // number alone is in 4 Bands.
  const fact = graphFactOf(vocabulary, word);
  if (fact) return { resolution: "exact", key: graphFactKey(fact) };

  const options = groupingKeyOptions(vocabulary);
  const scored = options
    .map((key, order) => {
      // An algorithm is also reached by its aliases, so a typo of `louvain` still finds Communities.
      const score = Math.min(
        ...[printGroupingKey(key), ...(key.kind === "algorithm" ? GROUPING_ALGORITHM_ALIASES[key.algorithm] : [])].map(
          (printed) => fuzzyScore(word, printed.toLowerCase())
        )
      );
      return { key, order, score };
    })
    .filter((entry) => Number.isFinite(entry.score))
    .sort((a, b) => a.score - b.score || a.order - b.order);
  if (scored.length > 0) return { resolution: "fuzzy", options: scored.map((entry) => entry.key) };

  const suggestions = options.slice(0, 3).map(printGroupingKey);
  return {
    resolution: "unknown",
    message: suggestions.length
      ? `No key called "${rawWord.trim()}". Try ${listWords(suggestions)}.`
      : `No key called "${rawWord.trim()}". There is nothing in the scene to group yet.`,
  };
};

/**
 * A word with Bands after it (`size in 4 bands`) names a number: a Graph fact's word that fact
 * (#216, `links in 4 bands`), any other word a node field's number. The vocabulary lists no number fields of a file yet (#213
 * offers them), so a field's word is taken as written; a node without a number there sits in "no
 * value". A key that is no number (folder, an algorithm, a yes or no fact) takes no Bands.
 */
const resolveBandsWord = (
  rawWord: string,
  bands: GroupingBands,
  vocabulary: GroupingKeyVocabulary | undefined,
  quoted: boolean
): GroupingKeyResolution => {
  const word = rawWord.trim();
  const lower = word.toLowerCase();
  if (!quoted && (FOLDER_WORDS.has(lower) || groupingAlgorithmNamed(lower))) {
    return { resolution: "unknown", message: `Only a number splits into Bands, and ${lower} is not one.` };
  }
  // A file's own field of the word stands; else a Graph fact of that name (#216).
  const fact = vocabulary?.fields.some((entry) => entry.field.toLowerCase() === lower) ? undefined : graphFactOf(vocabulary, word);
  if (fact && fact.kind !== "number") {
    return { resolution: "unknown", message: `Only a number splits into Bands, and ${fact.fact} is ${fact.kind === "yes-or-no" ? "yes or no" : "not one"}.` };
  }
  const number: GroupingNumber = fact ? { of: "fact", fact: fact.fact } : { of: "field", field: word };
  return { resolution: "exact", key: withKeyBands({ kind: "number", number }, bands) };
};

/** A Band key's phrase as the grammar writes it: ` in 4 bands`, ` in 5 equal-count bands`; "" for none. */
export const printBands = (key: GroupingKey): string => {
  const bands = keyBands(key);
  if (!bands) return "";
  return ` in ${bands.count} ${bands.method === "equal-counts" ? "equal-count " : ""}bands`;
};

/** Quotes a value the tokenizer would otherwise split or misread. */
const quoteIfNeeded = (value: string): string =>
  value === "" || /[\s,[\]"=<>!~]/.test(value) ? `"${value.replace(/"/g, "")}"` : value;

/** A field's or a relation's name, quoted as well when the grammar reads that word as a key of its own. */
const quoteKeyName = (name: string): string => (isReservedKeyWord(name) ? `"${name.replace(/"/g, "")}"` : quoteIfNeeded(name));

/** One key as the grammar spells it. */
export const printGroupingKey = (key: GroupingKey): string => {
  switch (key.kind) {
    case "folder":
      return "folder";
    case "field":
      return quoteKeyName(key.field);
    case "relation":
      return quoteKeyName(key.relation);
    // The word a person reads, not the stored name: `communities` for `louvain`. Both parse.
    case "algorithm":
      return groupingAlgorithmWord(key.algorithm);
    case "number":
      return `${numberWord(key.number)}${printBands(key)}`;
    // A Graph fact is printed by its name as it is, plain words the parser reads as one key (#216).
    case "fact":
      return key.fact;
    case "queries":
      return "queries";
    // The field's word with its steps phrase: the phrase is what makes it an order.
    case "order":
      return `${quoteKeyName(key.field)} in steps${key.unit ? ` by ${key.unit}` : ""}`;
  }
};

/** The word a number goes by: a Graph fact's name, or a field's. */
const numberWord = (number: GroupingNumber): string => {
  switch (number.of) {
    case "fact":
      return number.fact;
    case "field":
      return quoteKeyName(number.field);
  }
};

const conditionText = (effector: Effector): string | null =>
  effector.kind === "filter"
    ? `${effector.attr} ${effector.op} ${quoteIfNeeded(effector.value)}`
    : null;

/** The scope's conditions as the parser reads them, or null for a shape it can't write. */
const scopeConditions = (scope: Source): string[] | null => {
  if (scope.kind === "all") return [];
  if (scope.kind === "byKind") return [`kind = ${quoteIfNeeded(scope.nodeKind)}`];
  if (scope.kind === "derive") {
    const base = scopeConditions(scope.source);
    if (!base || (scope.source.kind !== "all" && scope.source.kind !== "byKind")) return null;
    const conditions = scope.effectors.map(conditionText);
    if (conditions.some((condition) => condition === null)) return null;
    return [...base, ...(conditions as string[])];
  }
  return null;
};

/**
 * The scope in brackets. The grammar only ever writes conditions; a scope some future caller
 * built from another Source prints as a placeholder rather than as text that would re-parse
 * into something else.
 */
export const printGroupingScope = (scope: Source): string => {
  const conditions = scopeConditions(scope);
  if (!conditions) return "[custom scope]";
  return conditions.length > 0 ? `[${conditions.join(", ")}]` : "";
};

const printGroupingWith = (spec: GroupingSpec, keyWord: (key: GroupingKey) => string): string => {
  const scope = spec.scope ? printGroupingScope(spec.scope) : "";
  return `group${scope ? ` ${scope}` : ""} by ${spec.keys.map((key) => keyWord(key)).join(" then ")}`;
};

/** The canonical text of a Grouping: `group [kind = code] by folder then communities`. */
export const printGrouping = (spec: GroupingSpec): string => printGroupingWith(spec, printGroupingKey);

/**
 * The text a Grouping's line carried before `communities` was its word (ticket 048): the
 * algorithm's own name, `group by louvain`. Saved lines still hold it as their label.
 */
const printLegacyGrouping = (spec: GroupingSpec): string =>
  printGroupingWith(spec, (key) => (key.kind === "algorithm" ? key.algorithm : printGroupingKey(key)));

/**
 * Whether a line's label is just its spec printed (so it follows the keys when they change),
 * today's text or the text an older line saved.
 */
export const isPrintedGroupingLabel = (label: string, spec: GroupingSpec): boolean =>
  label === printGrouping(spec) || label === printLegacyGrouping(spec);
