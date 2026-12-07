// Source primitives, the first stage of the Source -> Effector -> Action algebra. A Source
// resolves to a set of node ids and/or edge keys.
export type SourceDirection = "in" | "out" | "both";

export type Source =
  | { kind: "all" }
  | { kind: "byId"; ids: string[] }
  | { kind: "byKind"; nodeKind: string }
  | { kind: "byEdgeId"; keys: string[] }
  // Nodes incident to an edge of relationship `edgeType`; `direction` reserves an in/out
  // split (currently always resolves "both").
  | { kind: "byEdge"; edgeType: string; direction?: SourceDirection }
  | { kind: "byQueryResult"; queryId: string; minScore?: number }
  | { kind: "not"; source: Source }
  | { kind: "and"; sources: Source[] }
  | { kind: "or"; sources: Source[] }
  // Grouped sub-pipeline as a Source: resolve `source`, fold `effectors` over it in author
  // order, expose the result as a set (the parenthesized-group operand). Nestable.
  | { kind: "derive"; source: Source; effectors: Effector[] }
  // Arrow edge pattern (`A --> B`). Resolves to the `from`-side subject node set plus every
  // matched edge key; `to` is a pure constraint, never added to the result. `direction`
  // controls which incidence counts as a match.
  | { kind: "edgePattern"; from: Source; edgeType?: string; direction: SourceDirection; to?: Source }
  // A path through the Scene's graph (#152, #148, #233); see `PathSource`.
  | PathSource
  // A Group's members (#232): every node at any depth under Group `group` of the Grouping line
  // `grouping` (a query id), computed from the line's saved keys, so it resolves while the line
  // is switched off. A deleted line, a changed key or a Group that is gone resolves to nothing.
  | { kind: "inGroup"; grouping: string; group: string };

/**
 * A path through the Scene's graph (#152, #148, #233): the shortest routes between its stops in
 * order (one stop: its nodes joined to each other), never walking the `avoid` relations. Each
 * stop is any Source: a node or a box (`byId`), a Group (`inGroup`), a query's result. Re-found
 * whenever the graph or a stop changes, so the path is a first-class, re-runnable Query.
 */
export interface PathSource {
  kind: "path";
  stops: Source[];
  avoid?: string[];
  /** A route of more links than this, between two stops, is dropped. */
  maxHops?: number;
  /** `one` (the default) keeps one shortest route between two stops; `all` keeps every one. */
  routes?: "one" | "all";
}

// Effectors, the second stage: transform the resolved target set before the Action is applied,
// folded in author order over the running `{ nodes, edges }` set. `not`/`and`/`or` here operate
// on the running set (distinct from the Source-level set ops, which compose independent sets).
export type PredicateOp = "=" | "!=" | "~" | ">" | ">=" | "<" | "<=";

export type Effector =
  | { kind: "neighbors"; depth: number; direction: SourceDirection }
  | { kind: "filter"; attr: string; op: PredicateOp; value: string }
  | { kind: "not"; source: Source }
  | { kind: "and"; source: Source }
  | { kind: "or"; source: Source };

// Appearance/state Actions, the third stage. `hide` is terminal in the appearance fold; `label`
// stamps a persistent text label; `focus` is ranked but not materialized; `expand`/`collapse`
// are reserved no-ops; `select` accumulates the active set on the transient selection query.
export type Action =
  | "focus"
  | "label"
  | "highlight"
  | "dim"
  | "hide"
  | "expand"
  | "collapse"
  | "attract"
  | "hover"
  | "preview"
  | "select";

// Actions the engine materializes and that the command grammar / Query Explorer let users author;
// `focus` and the reserved `expand`/`collapse` no-ops are deliberately excluded.
export type EditableAction = Extract<Action, "label" | "highlight" | "dim" | "hide" | "attract">;

export interface DerivedQuery {
  id: string;
  source: Source;
  /** Ordered effectors folded over the resolved source set. May be empty. */
  effectors: Effector[];
  action: Action;
  /** transient queries (e.g. hover) are excluded from serialization. */
  transient?: boolean;
  /** `user` (default) = author-facing; `system` = app-created machinery. See `isSystemQuery`. */
  origin?: "user" | "system";
  /** Non-destructive on/off; `false` = parked (kept in snapshots, skipped by the derivation engine). */
  enabled?: boolean;
  /** Human-readable name (rename). */
  label?: string;
}

export const byId = (ids: readonly string[]): Source => ({ kind: "byId", ids: [...ids] });
export const byKind = (nodeKind: string): Source => ({ kind: "byKind", nodeKind });
export const byEdgeId = (keys: string[]): Source => ({ kind: "byEdgeId", keys });
export const inGroup = (grouping: string, group: string): Source => ({ kind: "inGroup", grouping, group });

/** A path stop as written: a Source, or a list of node ids (a `byId` stop). */
export type PathStopInput = Source | readonly string[];

const isIdList = (stop: unknown): stop is readonly string[] => Array.isArray(stop);

const stopSource = (stop: PathStopInput): Source => (isIdList(stop) ? byId(stop) : stop);

/** A path through `stops` in order; a list of ids is a `byId` stop. */
export const pathThrough = (
  stops: readonly PathStopInput[],
  avoid: readonly string[] = [],
  { maxHops, routes }: Pick<PathSource, "maxHops" | "routes"> = {},
): PathSource => ({
  kind: "path",
  stops: stops.map(stopSource),
  ...(avoid.length > 0 ? { avoid: [...avoid] } : {}),
  ...(maxHops !== undefined ? { maxHops } : {}),
  ...(routes === "all" ? { routes } : {}),
});

/**
 * A path's stops as Sources. A path saved before #233 kept each stop as a list of node ids; such
 * a stop reads as a `byId` stop, so an old Workspace or share link draws the same route.
 */
export const pathStopSources = (path: PathSource): Source[] =>
  (path.stops as readonly unknown[]).map((stop) => stopSource(stop as PathStopInput));

/** Whether a path still holds a stop saved before #233 (a list of ids). */
export const hasLegacyPathStops = (path: PathSource): boolean =>
  (path.stops as readonly unknown[]).some(isIdList);
export const byEdge = (
  edgeType: string,
  direction: SourceDirection = "both"
): Source => ({ kind: "byEdge", edgeType, direction });
// A Source backed by a prior materializing query's result, resolved through the query-result
// registry. `minScore` only constrains scored (semantic) results.
export const byQueryResult = (
  queryId: string,
  minScore?: number
): Source => ({ kind: "byQueryResult", queryId, minScore });
export const all = (): Source => ({ kind: "all" });

// Grouped sub-pipeline as a Source; see the `derive` Source kind above.
export const derive = (source: Source, effectors: Effector[]): Source => ({
  kind: "derive",
  source,
  effectors,
});

// Arrow edge pattern as a Source; see the `edgePattern` Source kind above.
export const edgePattern = (
  from: Source,
  direction: SourceDirection,
  edgeType?: string,
  to?: Source
): Source => ({ kind: "edgePattern", from, direction, edgeType, to });

export const neighbors = (
  depth: number,
  direction: SourceDirection = "both"
): Effector => ({ kind: "neighbors", depth, direction });

/** Keep running-set members whose node attribute `attr` compares `op` to `value`. */
export const filter = (attr: string, op: PredicateOp, value: string): Effector => ({
  kind: "filter",
  attr,
  op,
  value,
});

// Named distinctly from the Source-level `not`/`and`/`or` to keep running-set vs.
// independent-set composition unambiguous at call sites.
export const notEffector = (source: Source): Effector => ({ kind: "not", source });
export const andEffector = (source: Source): Effector => ({ kind: "and", source });
export const orEffector = (source: Source): Effector => ({ kind: "or", source });
