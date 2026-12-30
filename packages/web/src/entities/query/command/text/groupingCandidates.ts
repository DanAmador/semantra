import {
  groupingKeyOptions,
  parseGroupingText,
  printGrouping,
  printGroupingKey,
  printGroupingScope,
  resolveGroupingKeyWord,
  type GroupingKeyResolution,
  type GroupingTextParse,
} from "./groupingGrammar";
import type { CommandCandidate, QueryTextContext } from "./queryTextTypes";
import type { SourceResolution } from "./sourceResolution";
import { structuralCandidate } from "./structuralCandidate";

import type { Source } from "@/entities/query/model/derivedQuery";
import {
  graphFactOf,
  groupingAlgorithmHint,
  sameGroupingNumber,
  type GroupingKey,
  type GroupingKeyVocabulary,
  type GroupingSpec,
} from "@/entities/query/model/grouping";

/**
 * The palette's `group by` rows (#123). A fully typed Grouping is one runnable row that
 * creates the Grouping line; anything still being typed (a missing key, a partial word, a
 * typo) is offered as completion rows that act only once picked (the resolution-confidence
 * rule, `sourceResolution.ts`); anything that can't run is one disabled row saying why.
 */

/** The palette shows 8 rows; the Grouping rows never need more. */
const MAX_ROWS = 8;
/** Nesting suggestions under a runnable row. */
const MAX_NESTING_ROWS = 3;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const describeKey = (key: GroupingKey, vocabulary: GroupingKeyVocabulary | undefined): string => {
  const word = printGroupingKey(key);
  switch (key.kind) {
    case "folder":
      return vocabulary?.folder ? `${word} (${plural(vocabulary.folder.folderCount, "folder", "folders")})` : word;
    case "field": {
      const entry = vocabulary?.fields.find((candidate) => candidate.field === key.field);
      return entry ? `${word} (${plural(entry.distinct, "value", "values")})` : word;
    }
    case "relation": {
      const entry = vocabulary?.relations.find((candidate) => candidate.relation === key.relation);
      return entry ? `${word} (${plural(entry.count, "link", "links")})` : word;
    }
    case "algorithm":
      return `${word} (${groupingAlgorithmHint(key.algorithm, vocabulary)})`;
    case "number": {
      if (key.number.of === "field") return word;
      const fact = graphFactOf(vocabulary, key.number.fact);
      return fact ? `${word} (${fact.hint})` : word;
    }
    case "fact": {
      const fact = graphFactOf(vocabulary, key.fact);
      return fact ? `${word} (${fact.hint})` : word;
    }
    case "queries":
      return `${word} (each query line is a Group)`;
    case "order":
      return `${word} (one Group per step, in order)`;
  }
};

const hintFor = (spec: GroupingSpec, vocabulary: GroupingKeyVocabulary | undefined): string => {
  const scope = spec.scope ? printGroupingScope(spec.scope).replace(/^\[|\]$/g, "") : "";
  const keys = spec.keys.map((key) => describeKey(key, vocabulary)).join(", then ");
  return `Sorts nodes${scope ? ` where ${scope}` : ""} into Groups by ${keys}. Arranges and outlines them.`;
};

const specOf = (keys: GroupingKey[], scope: Source | undefined): GroupingSpec => ({
  keys,
  ...(scope ? { scope } : {}),
});

const groupingRow = (
  sourceText: string,
  spec: GroupingSpec,
  resolution: SourceResolution,
  vocabulary: GroupingKeyVocabulary | undefined
): CommandCandidate => {
  const label = printGrouping(spec);
  return {
    ...structuralCandidate({
      sourceText,
      id: `grouping:${label}`,
      variantId: "grouping",
      label,
      hint: hintFor(spec, vocabulary),
      commands: [{ family: "grouping", kind: "add", spec }],
      chips: [
        { kind: "action", label: "group by" },
        ...spec.keys.map((key) => ({ kind: "selector" as const, label: printGroupingKey(key) })),
      ],
      confidence: resolution === "fuzzy" ? 0.6 : 0.97,
    }),
    resolution,
  };
};

/** The word that is no key: the notes' own meaning, which Similar reads. */
const MEANING_WORD = "meaning";
const MEANING_ALONE = "Meaning groups notes on its own. Leave out the other keys.";

/** `group by meaning`, whole or being typed (three letters say it is not another key). */
const meaningRow = (sourceText: string, resolution: SourceResolution): CommandCandidate => ({
  ...structuralCandidate({
    sourceText,
    id: "grouping:meaning",
    variantId: "grouping",
    label: "group by meaning",
    hint: "Sorts notes into Groups about the same things.",
    commands: [{ family: "grouping", kind: "byMeaning" }],
    chips: [
      { kind: "action", label: "group by" },
      { kind: "selector", label: MEANING_WORD },
    ],
    confidence: resolution === "fuzzy" ? 0.6 : 0.97,
  }),
  resolution,
});

const blockedRow = (sourceText: string, message: string): CommandCandidate =>
  structuralCandidate({
    sourceText,
    id: `grouping:blocked:${sourceText}`,
    variantId: "grouping-blocked",
    label: sourceText,
    hint: `Can't run yet. ${message}`,
    commands: [],
    chips: [{ kind: "action", label: "group by" }],
    diagnostics: [{ severity: "error", message }],
    disabled: true,
  });

// Two numbers are the same key when they split the same number, whatever their Bands.
const sameKey = (a: GroupingKey, b: GroupingKey) => {
  if (a.kind === "number" && b.kind === "number") return sameGroupingNumber(a.number, b.number);
  if (a.kind === "order" && b.kind === "order") return a.field === b.field;
  return printGroupingKey(a) === printGroupingKey(b) && a.kind === b.kind;
};

/** `group by folder th` is `then` half typed: read it as `group by folder then `. */
const HALF_TYPED_THEN_RE = /\s+t(?:h(?:e(?:n)?)?)?\s*$/i;

const readParse = (text: string, words: readonly string[]): GroupingTextParse | null => {
  const parse = parseGroupingText(text, { words });
  const last = parse?.keyWords.at(-1);
  if (parse && last?.includes(" ") && !text.trimEnd().endsWith('"') && HALF_TYPED_THEN_RE.test(text)) {
    const then = parseGroupingText(text.replace(HALF_TYPED_THEN_RE, " then "), { words });
    // `number of t` may be a name of several words being typed, not a half typed then.
    if (!then?.diagnostics.some((diagnostic) => diagnostic.severity === "error" && !STILL_TYPING.includes(diagnostic.message))) {
      return then;
    }
  }
  return parse;
};

/** Errors that only mean the text is still being typed toward a key: completions, not a block. */
const STILL_TYPING = ['Add "by" and a key, like group by folder.', 'Name a key after "by", like folder or communities.', 'Name a key after "then".'];

export const groupingCandidates = (
  rawText: string,
  context: QueryTextContext
): CommandCandidate[] => {
  const sourceText = rawText.trim();
  // Absent means no data at hand (not "no data"): words are taken at face value.
  const vocabulary = context.groupingKeys;
  // A Graph fact's name of several words is one key (#216).
  const parse = readParse(rawText, vocabulary?.facts?.map((entry) => entry.fact) ?? []);
  if (!parse) return [];
  const options = groupingKeyOptions(vocabulary);
  const errors = parse.diagnostics.filter((d) => d.severity === "error").map((d) => d.message);

  const blocking = errors.find((message) => !STILL_TYPING.includes(message));
  if (blocking) return [blockedRow(sourceText, blocking)];

  const complete = (settled: GroupingKey[], resolution: SourceResolution = "fuzzy") =>
    options
      .filter((option) => !settled.some((key) => sameKey(key, option)))
      .map((option) => groupingRow(sourceText, specOf([...settled, option], parse.scope), resolution, vocabulary));

  if (!parse.hasBy) {
    // `group` or `group b`: offer the keys while the rest could still become `by`.
    const tail = parse.tail.trim().toLowerCase();
    if (tail && !"by".startsWith(tail)) return [];
    return complete([]).slice(0, MAX_ROWS);
  }

  const words = parse.keyWords.length > 0 ? parse.keyWords : [""];
  const settledWords = words.slice(0, -1);
  const draft = words.at(-1)!;
  // The Bands written after each word (`size in 4 bands`), by the word's place.
  const bandsAt = (index: number) => parse.keyBands?.[index] ?? null;
  // Whether a word was written in quotes: a field's name, never the grammar's own word (ticket 048).
  const quotedAt = (index: number) => parse.keyQuoted?.[index] ?? false;
  // The steps written after each word (`created in steps`), by the word's place.
  const stepsAt = (index: number) => parse.keySteps?.[index] ?? null;

  // A field the data calls "meaning" is that field, and so is the word in quotes.
  const isMeaning = (word: string, index: number) =>
    word.trim().toLowerCase() === MEANING_WORD &&
    !quotedAt(index) &&
    !vocabulary?.fields.some((entry) => entry.field.toLowerCase() === MEANING_WORD);
  if (words.some(isMeaning)) {
    const alone = words.length === 1 && !parse.scope && !bandsAt(0) && !stepsAt(0);
    return [alone ? meaningRow(sourceText, "exact") : blockedRow(sourceText, MEANING_ALONE)];
  }
  const meaningBegun =
    words.length === 1 && !parse.scope && !quotedAt(0) && draft.trim().length >= 3 && MEANING_WORD.startsWith(draft.trim().toLowerCase())
      ? [meaningRow(sourceText, "fuzzy")]
      : [];

  // Every key before the last one must name a key exactly; the first one that doesn't is
  // either offered with its close matches or blocks the row.
  const settled: GroupingKey[] = [];
  for (const [index, word] of settledWords.entries()) {
    const resolved = resolveGroupingKeyWord(word, vocabulary, bandsAt(index), quotedAt(index), stepsAt(index));
    if (resolved.resolution === "exact") {
      settled.push(resolved.key);
      continue;
    }
    if (resolved.resolution !== "fuzzy") return [blockedRow(sourceText, resolved.message)];
    const rest = settledWords.slice(index + 1).concat(draft ? [draft] : []);
    const restKeys = rest.map((restWord, offset) =>
      resolveGroupingKeyWord(restWord, vocabulary, bandsAt(index + 1 + offset), quotedAt(index + 1 + offset), stepsAt(index + 1 + offset))
    );
    const firstProblem = restKeys.find((entry) => entry.resolution !== "exact");
    if (firstProblem) return [blockedRow(sourceText, problemMessage(rest[restKeys.indexOf(firstProblem)], firstProblem))];
    const tail = restKeys.map((entry) => (entry as { key: GroupingKey }).key);
    return resolved.options
      .map((option) => [...settled, option, ...tail])
      .filter((keys) => new Set(keys.map(printGroupingKey)).size === keys.length)
      .map((keys) => groupingRow(sourceText, specOf(keys, parse.scope), "fuzzy", vocabulary))
      .slice(0, MAX_ROWS);
  }

  if (draft === "") return complete(settled).slice(0, MAX_ROWS);

  const resolved = resolveGroupingKeyWord(draft, vocabulary, bandsAt(words.length - 1), quotedAt(words.length - 1), stepsAt(words.length - 1));
  switch (resolved.resolution) {
    case "exact": {
      const keys = [...settled, resolved.key];
      const repeated = keys.find((key, index) => keys.findIndex((other) => sameKey(other, key)) !== index);
      if (repeated) {
        return [blockedRow(sourceText, `Each key can be used once, and "${printGroupingKey(repeated)}" is there twice.`)];
      }
      const spec = specOf(keys, parse.scope);
      return [
        groupingRow(sourceText, spec, "exact", vocabulary),
        ...complete(keys).slice(0, MAX_NESTING_ROWS),
      ];
    }
    case "fuzzy":
      return resolved.options
        .filter((option) => !settled.some((key) => sameKey(key, option)))
        .map((option) => groupingRow(sourceText, specOf([...settled, option], parse.scope), "fuzzy", vocabulary))
        .slice(0, MAX_ROWS - meaningBegun.length)
        .concat(meaningBegun);
    case "unavailable":
    case "unknown":
      return meaningBegun.length > 0 ? meaningBegun : [blockedRow(sourceText, resolved.message)];
  }
};

const problemMessage = (word: string, resolution: GroupingKeyResolution): string => {
  switch (resolution.resolution) {
    case "unavailable":
    case "unknown":
      return resolution.message;
    case "fuzzy":
      return `Check the key "${word}": did you mean ${printGroupingKey(resolution.options[0])}?`;
    case "exact":
      return "";
  }
};
