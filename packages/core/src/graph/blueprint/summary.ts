import { byName } from "./names";
import type { Blueprint, ParentEnd, RelationCharacter } from "./types";

/**
 * A Blueprint summary (#193): the kinds a Dataset has and the relations between them, each with
 * its character and the kinds at either end. What a Ready mapping keeps of the Dataset it was
 * made on, so its Blueprint can be drawn before anything is loaded, and what a published Mapping
 * shows. It names kinds and relations only: no counts, no fields, no node or link. Everything is
 * in name order, so two Datasets of one shape give the same summary whatever their sizes.
 * Plain JSON.
 */

/** A kind, by the name the Dataset shows it under ("" for nodes without one). */
export interface BlueprintSummaryKind {
  name: string;
}

/** The kinds at either end of a relation, as its links read: from `from` to `to`. */
export interface BlueprintSummaryPair {
  from: string;
  to: string;
}

interface SummaryRelationBase {
  /** The name the Dataset shows it under ("" for links without one). */
  name: string;
  /** In name order. A relation without a direction lists each pair once, its kinds in name order. */
  pairs: BlueprintSummaryPair[];
}

/** A relation with its character; a containment also says which end of its links is the parent. */
export type BlueprintSummaryRelation =
  | (SummaryRelationBase & { character: "containment"; parentEnd: ParentEnd })
  | (SummaryRelationBase & { character: Exclude<RelationCharacter, "containment"> });

export interface BlueprintSummary {
  /** In name order. */
  kinds: BlueprintSummaryKind[];
  /** In name order. */
  relations: BlueprintSummaryRelation[];
}

const pairsOf = (pairs: readonly BlueprintSummaryPair[]): BlueprintSummaryPair[] =>
  pairs.map((pair) => ({ from: pair.from, to: pair.to })).sort((a, b) => byName(a.from, b.from) || byName(a.to, b.to));

/**
 * A Blueprint's summary: its kinds and relations by name, without their counts or fields. Pure:
 * the same Blueprint gives the same summary, key for key, so two can be compared as JSON.
 */
export const summarizeBlueprint = (blueprint: Blueprint): BlueprintSummary => ({
  kinds: blueprint.kinds.map((kind) => ({ name: kind.name })).sort((a, b) => byName(a.name, b.name)),
  relations: blueprint.relations
    .map(
      (relation): BlueprintSummaryRelation =>
        relation.character === "containment"
          ? { name: relation.name, character: relation.character, parentEnd: relation.parentEnd, pairs: pairsOf(relation.pairs) }
          : { name: relation.name, character: relation.character, pairs: pairsOf(relation.pairs) },
    )
    .sort((a, b) => byName(a.name, b.name)),
});
