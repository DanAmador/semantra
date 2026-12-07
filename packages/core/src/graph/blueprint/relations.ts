import { byName, nameWords } from "./names";
import type {
  BlueprintRelation,
  ParentEnd,
  RelationCharacter,
  RelationPair,
} from "./types";

/** A similarity: at least this percentage of a relation's links have their reverse. */
const SIMILARITY_REVERSE_PERCENT = 70;
/** Whole words in a relation's name that say it is a similarity. */
const SIMILARITY_WORDS = new Set(["similar", "similarity", "related", "like", "alike"]);

/** Every link of one relation, as parallel arrays of node ids. */
export interface RelationLinks {
  sources: string[];
  targets: string[];
}

export interface CharacterOptions {
  hint: RelationCharacter | undefined;
  parentEndHint: ParentEnd | undefined;
  linkDirection: "meaningful" | "arbitrary";
}

type Character =
  | { character: "containment"; parentEnd: ParentEnd }
  | { character: Exclude<RelationCharacter, "containment"> };

const nameSaysSimilar = (name: string): boolean =>
  nameWords(name).some((word) => SIMILARITY_WORDS.has(word));

const PAIR_SEPARATOR = "\u0000";
const pairKey = (from: string, to: string): string => `${from}${PAIR_SEPARATOR}${to}`;

/** How many links have their reverse (a self-loop is its own reverse). */
const reversedLinks = (links: RelationLinks): number => {
  const count = links.sources.length;
  const present = new Set<string>();
  for (let index = 0; index < count; index += 1) {
    present.add(pairKey(links.sources[index]!, links.targets[index]!));
  }
  let reversed = 0;
  for (let index = 0; index < count; index += 1) {
    if (present.has(pairKey(links.targets[index]!, links.sources[index]!))) reversed += 1;
  }
  return reversed;
};

/**
 * A tree (or forest) when each link joins `children[i]` to its parent `parents[i]`: every
 * child has at most one parent, and following parents never comes back round. A self-loop
 * is a cycle.
 */
const isForest = (children: readonly string[], parents: readonly string[]): boolean => {
  const parentOf = new Map<string, string>();
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]!;
    if (parentOf.has(child)) return false;
    parentOf.set(child, parents[index]!);
  }
  // 1 = on the walk in progress, 2 = known to reach a root.
  const state = new Map<string, 1 | 2>();
  for (const start of parentOf.keys()) {
    const walk: string[] = [];
    for (let current: string | undefined = start; current !== undefined; ) {
      const seen = state.get(current);
      if (seen === 2) break;
      if (seen === 1) return false;
      state.set(current, 1);
      walk.push(current);
      current = parentOf.get(current);
    }
    for (const nodeId of walk) state.set(nodeId, 2);
  }
  return true;
};

/**
 * The relation's character, first rule that applies:
 * 1. the adapter's (or user's) hint;
 * 2. a name that says so (similar, related, like) -> similarity;
 * 3. links without a meaningful direction -> unknown;
 * 4. 70% or more of links have their reverse -> similarity;
 * 5. a tree read parent to child (each target has at most one incoming link, no cycle)
 *    -> containment with the parent at the source;
 * 6. a tree read child to parent (each source has at most one outgoing link, no cycle)
 *    -> containment with the parent at the target;
 * 7. otherwise -> dependency.
 * A parent-end hint picks the end of any containment; a one-to-one relation, a tree both
 * ways, otherwise gets `source`, as does a hinted containment that is a tree neither way.
 */
export const relationCharacter = (
  name: string,
  links: RelationLinks,
  options: CharacterOptions,
): Character => {
  const { hint } = options;
  if (hint !== undefined && hint !== "containment") return { character: hint };
  if (hint === undefined) {
    if (nameSaysSimilar(name)) return { character: "similarity" };
    if (options.linkDirection === "arbitrary") return { character: "unknown" };
    if (reversedLinks(links) * 100 >= links.sources.length * SIMILARITY_REVERSE_PERCENT) {
      return { character: "similarity" };
    }
  }
  const parentAtSource = isForest(links.targets, links.sources);
  const parentAtTarget = !parentAtSource && isForest(links.sources, links.targets);
  if (hint === undefined && !parentAtSource && !parentAtTarget) {
    return { character: "dependency" };
  }
  return {
    character: "containment",
    parentEnd: options.parentEndHint ?? (parentAtTarget ? "target" : "source"),
  };
};

/** Kind pairs, most links first. Without direction, each pair once, kinds in name order. */
const kindPairs = (
  links: RelationLinks,
  kindOf: ReadonlyMap<string, string>,
  directed: boolean,
): RelationPair[] => {
  const counts = new Map<string, RelationPair>();
  for (let index = 0; index < links.sources.length; index += 1) {
    let from = kindOf.get(links.sources[index]!)!;
    let to = kindOf.get(links.targets[index]!)!;
    if (!directed && to < from) [from, to] = [to, from];
    const key = pairKey(from, to);
    const pair = counts.get(key);
    if (pair) pair.count += 1;
    else counts.set(key, { from, to, count: 1 });
  }
  return [...counts.values()].sort(
    (a, b) => b.count - a.count || byName(a.from, b.from) || byName(a.to, b.to),
  );
};

export const describeRelation = (
  name: string,
  links: RelationLinks,
  kindOf: ReadonlyMap<string, string>,
  options: CharacterOptions,
): BlueprintRelation => {
  const found = relationCharacter(name, links, options);
  const count = links.sources.length;
  if (found.character === "containment") {
    return {
      name,
      count,
      pairs: kindPairs(links, kindOf, true),
      character: "containment",
      parentEnd: found.parentEnd,
      directed: true,
    };
  }
  const directed = found.character === "dependency";
  return {
    name,
    count,
    pairs: kindPairs(links, kindOf, directed),
    character: found.character,
    directed,
  };
};
