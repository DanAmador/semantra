import {
  COMMUNITIES_KEY,
  groupingKeyChoice,
  groupingKeyAliases,
  groupingKeyChoices,
  groupingKeyWord,
  sameKey,
  type GroupingKeyChoice,
} from "./groupingKeyLabels";

import type { GroupingKey, GroupingKeyVocabulary, GroupingSpec } from "@/entities/query/model/grouping";
import { KIND_FIELD } from "@/features/scene/derivation/groupings/groupingGraphInput";

/**
 * What the Group by key menu shows (#038): a search over every key, and four rows up front, the
 * top 3 keys and Communities. React-free, so the menu only draws what this decides.
 */

/** How many keys come first, beside Communities. */
export const TOP_KEY_COUNT = 3;

/** A field's split reads well at 2 to 12 Groups: fewer is no split, more is a list to scroll. */
const READABLE_GROUPS = { min: 2, max: 12 } as const;

/**
 * The keys in the order they read best here: Folder, Kind, then the fields that split into 2 to 12
 * Groups, the one covering the most nodes first (a tie goes to the smaller split, then to the
 * vocabulary's order). Folder is there when the nodes carry a path, Kind when they have more than
 * one kind, whatever its split. Only keys the vocabulary offers; a field outside the readable
 * range is not ranked at all, the search and Show all still reach it.
 */
export const rankGroupingKeys = (vocabulary: GroupingKeyVocabulary | undefined): GroupingKey[] => {
  const ranked: GroupingKey[] = [];
  if (!vocabulary || vocabulary.folder) ranked.push({ kind: "folder" });
  const fields = vocabulary?.fields ?? [];
  if (fields.some((entry) => entry.field === KIND_FIELD)) ranked.push({ kind: "field", field: KIND_FIELD });
  const readable = fields
    .map((entry, order) => ({ entry, order }))
    .filter(
      ({ entry }) =>
        entry.field !== KIND_FIELD && entry.distinct >= READABLE_GROUPS.min && entry.distinct <= READABLE_GROUPS.max
    )
    .sort((a, b) => b.entry.covered - a.entry.covered || a.entry.distinct - b.entry.distinct || a.order - b.order);
  for (const { entry } of readable) ranked.push({ kind: "field", field: entry.field });
  return ranked;
};

/** The first {@link TOP_KEY_COUNT} ranked keys, skipping any in `unavailable` (a key used at another level). */
export const topGroupingKeys = (
  vocabulary: GroupingKeyVocabulary | undefined,
  unavailable: readonly GroupingKey[] = []
): GroupingKey[] =>
  rankGroupingKeys(vocabulary)
    .filter((key) => !unavailable.some((other) => sameKey(key, other)))
    .slice(0, TOP_KEY_COUNT);

/**
 * Every key the menu can pick at `slot`: the vocabulary's. A key already used at another level is
 * not offered (the prototype's rule). The slot's own key is always a row, even one the vocabulary
 * does not list.
 */
export const keyMenuChoices = (
  spec: GroupingSpec,
  slot: number,
  vocabulary: GroupingKeyVocabulary | undefined
): GroupingKeyChoice[] => {
  const listed = groupingKeyChoices(vocabulary).filter(
    (choice) => !spec.keys.some((key, index) => index !== slot && sameKey(choice.key, key))
  );
  const current = spec.keys[slot];
  return current && !listed.some((choice) => sameKey(choice.key, current))
    ? [...listed, groupingKeyChoice(current, vocabulary)]
    : listed;
};

/**
 * The keys shown before anything is typed or expanded, in order: the top 3, Communities, then
 * the current key when it is none of those, so it always shows.
 */
export const keyMenuUpFront = (
  spec: GroupingSpec,
  slot: number,
  vocabulary: GroupingKeyVocabulary | undefined
): GroupingKey[] => {
  const current = spec.keys[slot];
  const others = spec.keys.filter((_, index) => index !== slot);
  return [
    ...topGroupingKeys(vocabulary, others),
    COMMUNITIES_KEY,
    ...(current ? [current] : []),
  ];
};

/** Splits a search into its lower case words. */
const wordsOf = (text: string): string[] => text.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * How well one search word matches a choice, lower is better, or null for no match: its label
 * starts with it, a word of its label does, its label has it inside, or only its hint, the word
 * its line reads, or an alias of it does (so `louvain` still finds Communities).
 */
const matchTier = (choice: GroupingKeyChoice, word: string): number | null => {
  const label = choice.label.toLowerCase();
  if (label.startsWith(word)) return 0;
  if (label.split(/[^a-z0-9]+/).some((part) => part.startsWith(word))) return 1;
  if (label.includes(word)) return 2;
  if (choice.hint.toLowerCase().includes(word)) return 3;
  if ([groupingKeyWord(choice.key), ...groupingKeyAliases(choice.key)].some((alias) => alias.toLowerCase().includes(word))) return 3;
  return null;
};

/**
 * The choices a search keeps: every word must match the label, the hint or the line's word.
 * Labels that match come before hints that do; within one tier the menu's order stands. An empty
 * search keeps them all.
 */
export const filterKeyChoices = (choices: readonly GroupingKeyChoice[], query: string): GroupingKeyChoice[] => {
  const words = wordsOf(query);
  if (words.length === 0) return [...choices];
  const kept: { choice: GroupingKeyChoice; tier: number; order: number }[] = [];
  choices.forEach((choice, order) => {
    const tiers = words.map((word) => matchTier(choice, word));
    if (tiers.some((tier) => tier === null)) return;
    kept.push({ choice, tier: Math.max(...(tiers as number[])), order });
  });
  return kept.sort((a, b) => a.tier - b.tier || a.order - b.order).map((entry) => entry.choice);
};

export interface KeyMenuRows {
  rows: GroupingKeyChoice[];
  /** How many keys the rows leave out: what "Show all (N)" would add. Zero while searching or expanded. */
  hiddenCount: number;
}

/**
 * The rows the menu draws. A search shows every key it matches. Otherwise `upFront` leads (in its
 * order, each once, those the menu offers), and expanded adds every other key after them in the
 * engine's order, so Show all grows the list downward without moving what was there.
 */
export const keyMenuRows = (
  choices: readonly GroupingKeyChoice[],
  options: { upFront: readonly GroupingKey[]; expanded: boolean; query: string }
): KeyMenuRows => {
  if (options.query.trim() !== "") return { rows: filterKeyChoices(choices, options.query), hiddenCount: 0 };
  const rows: GroupingKeyChoice[] = [];
  for (const key of options.upFront) {
    const choice = choices.find((candidate) => sameKey(candidate.key, key));
    if (choice && !rows.includes(choice)) rows.push(choice);
  }
  if (!options.expanded) return { rows, hiddenCount: choices.length - rows.length };
  return { rows: [...rows, ...choices.filter((choice) => !rows.includes(choice))], hiddenCount: 0 };
};
