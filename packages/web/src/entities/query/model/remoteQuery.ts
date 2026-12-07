import type { ConnectorId } from "./connector";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";

export interface ResolvedEntity { id: string; label: string; description?: string; }
export interface ResolvedProperty { id: string; label: string; }
export type NumericMatchOp = "=" | ">" | ">=" | "<" | "<=";
export type MatchPredicate =
  | { kind: "entity"; property: ResolvedProperty; value: ResolvedEntity }
  | { kind: "number"; property: ResolvedProperty; op: NumericMatchOp; value: number };

/** A human term the grammar could not turn into a connector reference. */
export interface UnresolvedTerm { role: "entity" | "property" | "type"; text: string }

// What a connector reports back for a `find <type> where ...` phrase; an unresolvable term
// lands in `unresolved` (blocking execution) rather than being dropped or guessed at.
export interface MatchTermResolution {
  type?: ResolvedEntity;
  predicates: MatchPredicate[];
  unresolved: UnresolvedTerm[];
}
/**
 * A load narrowed to some of the Dataset's nodes (plugin spec §10, R14): each root, everything it
 * contains through the Blueprint's containment relations, and, for a root that contains nothing,
 * its neighbours within `hops` link hops. Raw ids of the Dataset (a vault's paths). It is read
 * against the Dataset's contents every time the query runs, never frozen to a list of notes.
 */
export interface LoadWithin {
  roots: string[];
  hops?: 1 | 2;
  /**
   * How many containment levels below each root to bring: 0 the roots alone, 1 the roots and their
   * direct children (a top level and the next one down). Absent: everything contained, however deep.
   */
  depth?: number;
}

export type RemoteOperation =
  | { kind: "load"; within?: LoadWithin }
  | { kind: "lookup"; entity: ResolvedEntity; depth: 0 | 1 | 2; direction: "in" | "out" | "both"; limit: number }
  | { kind: "path"; sources: ResolvedEntity[]; targets: ResolvedEntity[]; semantic?: { intent: string; beamWidth?: number } }
  | { kind: "match"; type: ResolvedEntity; predicates: MatchPredicate[]; limit: number }
  | { kind: "expand"; anchor: ResolvedEntity; property: ResolvedProperty; direction: "in" | "out"; limit: number }
  | { kind: "semantic"; text: string; threshold01: number; limit: number };
export interface RemoteQueryPlan { kind: "remote"; connectorId: ConnectorId; sourceId: string; sourceName: string; operation: RemoteOperation; }
export interface RemoteQueryDescriptor { id: string; plan: RemoteQueryPlan; }
export interface RemoteQueryResult {
  descriptor: RemoteQueryDescriptor;
  payload: RawGraphPayload;
  answer?: string;
  inSceneIds: Set<string>;
  materializableIds: Set<string>;
}
export interface QueryProposal {
  canonicalText: string;
  plan: RemoteQueryPlan;
  explanation: string;
  unresolved: UnresolvedTerm[];
  warnings: string[];
}

// In-progress authoring state for the palette's compose phase. `load` and `semantic` are
// deliberately absent: `load` is minted by attaching a source, and `semantic` is authored as a
// SinkProducer (a sink names no source, so it's not a remote draft).
export type RemoteQueryDraft =
  | { kind: "lookup"; entityText: string; depth: 0 | 1 | 2 }
  | { kind: "path"; sourceText: string; targetText: string; intent: string }
  | { kind: "match"; typeText: string; filters: Array<{ field: string; value: string }>; limit: number };

// Neighbor cap for a lookup. Not recoverable from canonical text, so every surface authoring
// a lookup must use this same value or a re-parsed plan would differ from the one that printed it.
export const LOOKUP_LIMIT_DEFAULT = 80;

// Every id a plan's operation bound, mapped to its label (turns a `Q20811` into an `Ada` pill).
// Reads labels the plan already resolved rather than doing a second lookup that could disagree.
export const entityLabelsFromPlan = (plan: RemoteQueryPlan): Map<string, string> => {
  const labels = new Map<string, string>();
  const add = (entity: { id: string; label: string }) => {
    if (entity.id) labels.set(entity.id, entity.label);
  };
  const operation = plan.operation;
  switch (operation.kind) {
    case "lookup":
      add(operation.entity);
      break;
    case "path":
      operation.sources.forEach(add);
      operation.targets.forEach(add);
      break;
    case "match":
      add(operation.type);
      for (const predicate of operation.predicates) {
        add(predicate.property);
        if (predicate.kind === "entity") add(predicate.value);
      }
      break;
    case "expand":
      add(operation.anchor);
      add(operation.property);
      break;
    case "semantic":
    case "load":
      break;
  }
  return labels;
};

export const remoteResultId = (queryId: string): string => `named:remote:${queryId}`;
export const validateRemoteOperation = (operation: RemoteOperation): void => {
  switch (operation.kind) {
    case "lookup":
      if (![0, 1, 2].includes(operation.depth)) throw new Error("lookup depth must be 0, 1, or 2");
      if (operation.limit <= 0) throw new Error("remote query limit must be positive");
      return;
    case "match": case "semantic": case "expand":
      if (operation.limit <= 0) throw new Error("remote query limit must be positive");
      return;
    case "load":
      if (operation.within) {
        if (operation.within.roots.length === 0) throw new Error("load within needs at least one root");
        if (operation.within.hops !== undefined && ![1, 2].includes(operation.within.hops)) {
          throw new Error("load within hops must be 1 or 2");
        }
        const { depth } = operation.within;
        if (depth !== undefined && !(Number.isInteger(depth) && depth >= 0)) {
          throw new Error("load within depth must be a whole number, 0 or more");
        }
      }
      return;
    case "path": return;
  }
};
