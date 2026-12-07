import type { Source } from "./derivedQuery";
import { isSerializableQuery, isUserQuery, queryRole, type Role } from "./queryOrigin";

/**
 * An ordered set of query blocks, each DECLARING a graph state at its position,
 * never a delta from its predecessor. Declarative buys three things a delta model
 * cannot: random access (jump straight to block 4), reversible scrubbing (go back
 * without inverting anything), and generatable sequences. It also means a block
 * never depends on the path taken to reach it, so a failed block cannot corrupt
 * the ones after it.
 *
 * PLACEMENT: `entities/query/model/` so `entities/workspace/workspaceDoc.ts` can
 * import SIDEWAYS to a sibling entity. Putting these under `features/` would add a
 * 12th `entities -> features` inversion to the eleven tracked as unfenced-pending-
 * migration in `eslint.config.mjs:69-74`.
 *
 * React-free by rule 7: this module is types and pure functions only.
 */
export interface QuerySequence {
  id: string;
  title: string;
  blocks: QueryBlock[];
  /**
   * Present on an ordered Timeline: its steps are worked out again from the Scene's nodes when the
   * data changes (`features/scene/sequence/orderByField.ts`). Editing a step by hand drops it, and
   * the Timeline is manual from then on. An older Workspace has none.
   */
  order?: SequenceOrder;
}

/** What an ordered Timeline orders by: the node property, and which nodes it grows (absent is the whole Scene). */
export interface SequenceOrder {
  orderBy: string;
  scope?: Source;
  /**
   * What a step shows: everything up to its value (`grow`, the default when absent, so an older
   * Workspace loads as it was) or only the nodes whose value falls inside that step (`slice`).
   */
  mode?: "grow" | "slice";
}

/**
 * An ordered Timeline's hide query ids (`features/scene/sequence/orderedTimeline.ts`): step k's
 * own hide is `<id>:hide:<k>`, and in One step mode the hide below it is `<id>:hide:below:<k>`.
 * The history (`queryHistoryStore.ts`) finds a Timeline's hides with {@link timelineOfHide}, so the
 * shape lives here once (AGENTS checklist 10).
 */
export const hideQueryId = (timelineId: string, index: number): string => `${timelineId}:hide:${index}`;

export const belowQueryId = (timelineId: string, index: number): string => `${timelineId}:hide:below:${index}`;

const HIDE_QUERY_ID = /^(.+):hide:(?:below:)?\d+$/;

/** The Timeline a hide query belongs to, parsed from the id {@link hideQueryId} or {@link belowQueryId} built; else undefined. */
export const timelineOfHide = (queryId: string): string | undefined => HIDE_QUERY_ID.exec(queryId)?.[1];

/**
 * Semantic anchor keys, resolved to DOM targets at play time by
 * `features/tour/tourAnchors.ts`. Joyride's step shape never enters the
 * persisted document: persisting CSS selectors would mean a class rename
 * silently breaks every saved tour, and would leak a third-party schema
 * into our format.
 */
export type TourAnchorKey =
  | "canvas"
  | "command-palette"
  | "scene-queries-panel"
  | "filmstrip"
  | "filters"
  | "group-control"
  | "layout-presets"
  | "blueprint-toggle"
  | "datasets"
  | "share"
  | "inspector-panel"
  | "datasets-panel";

/**
 * Gate keys. Every gate is OPERATION-AGNOSTIC on purpose: the previous design
 * watched for an `expand` operation, but right-click Expand mints
 * `{kind:"lookup"}` (`wikidataConnector/nodeActions.ts:87`), so the gate could
 * never fire. Watching "material was added" instead is correct for every route
 * a visitor might take.
 */
export type TourGateKey =
  | "block-settled"
  | "edge-hovered"
  | "material-added"
  | "query-toggled"
  | "palette-opened"
  | "node-inspected";

/**
 * The layout presets a block may declare. A closed list of the built-in, user-facing
 * presets (`features/scene/graph/simulation/domain/presets.ts`), spelled here because this
 * module is React-free and may not import from `features/`.
 */
export type BlockLayout = "force" | "tree" | "cluster" | "radial";

/** Copy shown when a block is played as a tour beat. */
export interface BlockNarration {
  title: string;
  body: string;
}

export interface QueryBlock {
  id: string;
  label?: string;
  /** Handles enabled at this position. Everything else in the universe is disabled. */
  enables: string[];
  /** Applied on entry. An ABSENT field is left alone, never reset to a default. */
  view?: {
    dimensionality?: 2 | 3;
    showEdgeLabelsOnHover?: boolean;
    /** The layout preset to switch to. Absent keeps whatever layout is on. */
    layout?: BlockLayout;
  };
  /**
   * Present on tour beats, absent on ordinary captured blocks. A tour IS a
   * sequence with copy attached, so narration rides on the block rather than
   * living in a parallel document that nothing reads back.
   */
  narration?: BlockNarration;
  /** Where the tooltip points. Absent centers the step. */
  anchor?: TourAnchorKey;
  /** Advisory gate on this beat's Next. Absent means free advance. */
  gate?: TourGateKey;
}

/**
 * Every handle any block mentions. DERIVED ON READ, never stored, so it cannot
 * drift from the blocks.
 *
 * Reconciliation only ever touches handles inside this set: queries the visitor
 * authored outside the sequence are left exactly as they are. Without this rule,
 * scrubbing into a sequence would silently prune someone's working scene, which is
 * the failure class that killed the previous design.
 *
 * Order is first-mention, and stable: the reconciler iterates it twice and its
 * tests assert call order.
 */
export const sequenceUniverse = (sequence: QuerySequence): string[] => {
  const seen = new Set<string>();
  const universe: string[] = [];
  for (const block of sequence.blocks) {
    for (const handle of block.enables) {
      if (seen.has(handle)) continue;
      seen.add(handle);
      universe.push(handle);
    }
  }
  return universe;
};

// A monotonic counter guarantees uniqueness within a tick, which `Math.random()`
// alone does not. This is NOT the module-level mutable state spec §8 bans: that ban
// is about state leaking into `serializeWorkspace` on the 5-second autosave. A
// counter is never read by serialization.
let idCounter = 0;

/** Ids are opaque. Tests pass explicit ids rather than relying on these. */
export const makeSequenceId = (): string =>
  `seq-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

export const makeBlockId = (): string =>
  `blk-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

/**
 * The structural shape `captureBlock` needs. Deliberately not `NamedQuery`, so the
 * tests can pass object literals and the model layer stays free of the full query
 * type's transitive imports.
 */
export interface CapturableQuery {
  id: string;
  handle: string;
  origin?: "user" | "system";
  transient?: boolean;
  role?: Role;
  enabled?: boolean;
  producer?: { kind?: string };
}

/**
 * Snapshot the currently enabled, serializable, user-authored queries as a block.
 *
 * The filter is `isSerializableQuery` AND `isUserQuery` AND `queryRole(q) ===
 * "structural"`, not the spec's `origin !== "system"` (correction C3):
 * `isSerializableQuery` deliberately admits `kind-hide:`, `selection:`,
 * `attach:`, `edge-hide:` and `load-all:` rows, so an origin-only test would
 * capture visibility machinery as if it were a user query.
 *
 * The `queryRole` conjunct is NOT redundant with `isUserQuery`. The real shipped
 * selection row is `{ id: "selection:current", handle: "selection", origin:
 * "user", producer: { kind: "pipeline" }, action: "label", enabled: true }` -- it
 * carries an EXPLICIT `origin: "user"`, not an absent one. `isSystemQuery` checks
 * `origin` FIRST and short-circuits, so for this row it returns `false` without
 * ever reaching the id-prefix fallback, which means `isUserQuery` alone returns
 * true and the row survives the filter. Only `queryRole(q) === "structural"`
 * catches it, because `queryRole` reads the `selection:`/`kind-hide:` prefix
 * regardless of what `origin` claims. Keep both conjuncts: `isUserQuery` catches
 * an explicit `origin: "system"` or `transient: true`, and `queryRole` catches
 * prefixed machinery that lies about its origin.
 *
 * `enabled !== false` (not `enabled === true`): a fresh query has `enabled`
 * undefined and is on.
 *
 * `extraHandles` are recorded after the capturable ones, once each: how Capture and Update block
 * add the live Group by's frozen copy, which `capturableHandles` leaves out (R24).
 *
 * `view` is left ABSENT on purpose. Capturing the scene's dimensionality on every
 * block would make every captured sequence stomp the viewer's 2D/3D choice, which
 * the "absent field is left alone" rule exists to prevent. Declaring view state
 * stays a deliberate authoring act, which S4 will surface.
 */
export const captureBlock = (
  queries: readonly CapturableQuery[],
  options: { label?: string; id?: string; extraHandles?: readonly string[] } = {},
): QueryBlock => {
  return {
    id: options.id ?? makeBlockId(),
    ...(options.label === undefined ? {} : { label: options.label }),
    enables: [...new Set([...capturableHandles(queries), ...(options.extraHandles ?? [])])],
  };
};

/** Whether the query is a Grouping line, the live Group by or a frozen copy of it. */
const isGroupingLine = (query: CapturableQuery): boolean => query.producer?.kind === "grouping";

/**
 * The handles {@link captureBlock} would record right now. Extracted so drift
 * detection compares against the EXACT same filter a capture uses; two
 * independent copies of this predicate would drift apart and report phantom
 * changes.
 *
 * Grouping lines are left out, frozen copies included (scene-chrome R24): a copy is user-origin
 * and structural, but it is captured only as the live Group by's stand-in (Capture adds it, see
 * `captureBlock`'s `extraHandles`), never on its own. A copy a Group's hide made, or an older
 * Workspace kept, is not part of what a Block shows.
 */
export const capturableHandles = (
  queries: readonly CapturableQuery[],
): string[] =>
  queries
    .filter((q) => isSerializableQuery(q))
    .filter((q) => isUserQuery(q))
    .filter((q) => queryRole(q) === "structural")
    .filter((q) => !isGroupingLine(q))
    .filter((q) => q.enabled !== false)
    .map((q) => q.handle);

/** How the live scene differs from what a block declares. */
export interface BlockDrift {
  /** Enabled in the scene, not declared by the block. */
  added: string[];
  /** Declared by the block, not enabled in the scene. */
  removed: string[];
  drifted: boolean;
}

/**
 * Compare the live query state against the block that is supposed to describe it.
 *
 * Query state is authoritative for what is ON SCREEN; a block is an explicit
 * snapshot. The two can legitimately disagree the moment someone toggles a query
 * in the Scene Queries panel, and until this existed that disagreement was
 * invisible: the edit simply vanished the next time the block was clicked,
 * because `goToBlock` reconciles the scene back to `block.enables`. Surfacing the
 * difference is what makes "Recapture" a real choice instead of a silent loss.
 *
 * Set comparison, not order comparison: `enables` order is capture order and
 * carries no meaning, so a reordered-but-equal set is NOT drift.
 *
 * Grouping handles are ignored (R24): a Block names a frozen copy of the Group by, while the
 * Scene's Group by is the one live line, so the two never compare handle to handle. The
 * declared handles that resolve to a Grouping line in `queries` are left out of `removed`.
 */
export const blockDrift = (
  block: QueryBlock,
  queries: readonly CapturableQuery[],
): BlockDrift => {
  const live = new Set(capturableHandles(queries));
  const groupingHandles = new Set(queries.filter(isGroupingLine).map((q) => q.handle));
  const declared = new Set(block.enables.filter((handle) => !groupingHandles.has(handle)));
  const added = [...live].filter((handle) => !declared.has(handle));
  const removed = [...declared].filter((handle) => !live.has(handle));
  return { added, removed, drifted: added.length > 0 || removed.length > 0 };
};
