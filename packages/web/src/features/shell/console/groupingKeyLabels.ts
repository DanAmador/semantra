import { groupingKeyOptions, printBands, printGroupingKey } from "@/entities/query/command/text/groupingGrammar";
import {
  graphFactOf,
  GROUPING_ALGORITHM_ALIASES,
  groupingAlgorithmHint,
  groupingAlgorithmWord,
  isCommunityField,
  keyBands,
  sameGroupingNumber,
  type GroupingKey,
  type GroupingKeyVocabulary,
  type GroupingNumber,
} from "@/entities/query/model/grouping";
import { KIND_FIELD } from "@/features/scene/derivation/groupings/groupingGraphInput";
import { getHost, isEmbedded } from "@/shared/host/currentHost";

/**
 * The Grouping line's key words in plain language (#129): the word on the line ("folder") and
 * each menu choice's name and one-line hint, over the engine's key vocabulary and in its order.
 */

/** The key as the line reads it: `folder`, `community`, `communities` (the stored `louvain`). */
export const groupingKeyWord = (key: GroupingKey): string => {
  switch (key.kind) {
    case "folder":
      return "folder";
    case "field":
      return key.field;
    case "relation":
      return key.relation;
    case "algorithm":
      return groupingAlgorithmWord(key.algorithm);
    // A number reads with its Bands: the phrase is what makes it a number.
    case "number":
      return `${numberWord(key.number)}${printBands(key)}`;
    // A Graph fact by its own name (#216).
    case "fact":
      return key.fact;
    case "queries":
      return "queries";
    case "order":
      return printGroupingKey(key);
  }
};

/** The word a number goes by: a Graph fact's name, or a field's. */
const numberWord = (number: GroupingNumber): string => {
  switch (number.of) {
    case "fact":
      return number.fact;
    case "field":
      return number.field;
  }
};

/**
 * Whether `a` is the key `b` names, by kind and word. Shared by every menu that checks a key
 * against a spec's current one (the live line's `GroupKeyMenu` and the toolbar's `GroupControl`);
 * `groupingLineEdit.ts`'s own `sameKey` answers a different question (is this key already used
 * at another slot, both sides always defined) and stays separate.
 */
export const sameKey = (a: GroupingKey, b: GroupingKey | undefined): boolean => {
  if (b === undefined || a.kind !== b.kind) return false;
  // Two numbers are the same key when they split the same number, whatever their Bands.
  if (a.kind === "number" && b.kind === "number") return sameGroupingNumber(a.number, b.number);
  return groupingKeyWord(a) === groupingKeyWord(b);
};

const capitalized = (word: string): string => (word ? word[0].toUpperCase() + word.slice(1) : word);

export interface GroupingKeyChoice {
  key: GroupingKey;
  label: string;
  hint: string;
}

/**
 * Communities: the Louvain key under the name people use (ticket 048). Its menu row, the line,
 * the toolbar and the palette's grammar all say `communities`; the stored key stays
 * `algorithm: louvain`, so every saved Grouping is untouched and a later algorithm behind it
 * changes nothing stored. The grammar still reads `louvain`.
 */
export const COMMUNITIES_KEY: GroupingKey = { kind: "algorithm", algorithm: "louvain" };

/** The hint under a Graphify field named `community`: it is the file's own, not what Communities finds. */
const COMMUNITY_FIELD_HINT = "the file's own community field";

/** Other words a menu search finds a key by: an algorithm's aliases, `louvain` among them. */
export const groupingKeyAliases = (key: GroupingKey): readonly string[] =>
  key.kind === "algorithm" ? GROUPING_ALGORITHM_ALIASES[key.algorithm] : [];

/** The key menu's row for the query lines (the line itself reads `queries`). */
const QUERIES_LABEL = "Query lines";

/** The hint under the key menu's "Query lines" row. */
const QUERIES_HINT = "Each query line is a Group";

const hintFor = (key: GroupingKey, vocabulary: GroupingKeyVocabulary | undefined): string => {
  switch (key.kind) {
    case "folder":
      return isEmbedded() || getHost().preferredLayout === "thin" ? "by folder" : "the folder path, by level";
    case "field":
      if (key.field === KIND_FIELD) return "the node's kind";
      return isCommunityField(key.field) ? COMMUNITY_FIELD_HINT : `the ${key.field} field`;
    case "relation": {
      const entry = vocabulary?.relations.find((relation) => relation.relation === key.relation);
      return entry && !entry.containment
        ? `along its ${entry.count} ${key.relation} ${entry.count === 1 ? "link" : "links"}`
        : `a tree of its ${key.relation} links`;
    }
    case "algorithm":
      return groupingAlgorithmHint(key.algorithm, vocabulary);
    case "number":
      return `${numberHint(key.number, vocabulary)}, in ${bandCountOf(key)} Bands`;
    case "fact": {
      const entry = graphFactOf(vocabulary, key.fact);
      return `${entry?.hint ?? key.fact}: ${entry?.categories?.join(", ") ?? "yes or no"}`;
    }
    case "queries":
      return QUERIES_HINT;
    case "order":
      return `the ${key.field} field in order, one Group per step`;
  }
};

/** What a number is: a field's number, or what a Graph fact is (and nothing of any field). */
const numberHint = (number: GroupingNumber, vocabulary: GroupingKeyVocabulary | undefined): string => {
  switch (number.of) {
    case "field":
      return `the ${number.field} field's number`;
    case "fact":
      return graphFactOf(vocabulary, number.fact)?.hint ?? number.fact;
  }
};

/** How many Bands a Band key makes, for its hint. */
const bandCountOf = (key: GroupingKey): number => keyBands(key)?.count ?? 0;

/** A key's menu row: its name and one-line hint. */
export const groupingKeyChoice = (key: GroupingKey, vocabulary: GroupingKeyVocabulary | undefined): GroupingKeyChoice => ({
  key,
  label: key.kind === "queries" ? QUERIES_LABEL : capitalized(groupingKeyWord(key)),
  hint: hintFor(key, vocabulary),
});

/** Every key the data offers, in the engine's order (`groupingKeyOptions`). */
export const groupingKeyChoices = (vocabulary: GroupingKeyVocabulary | undefined): GroupingKeyChoice[] =>
  groupingKeyOptions(vocabulary).map((key) => groupingKeyChoice(key, vocabulary));
