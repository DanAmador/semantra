import type { Effector, Source } from "./derivedQuery"; // eslint-disable-line import/order -- import/order misgroups this file's mixed ./ + @/ + re-export layout; the rule both requires and forbids the group separator here, so it can't be satisfied per-file.
export { isSerializableQuery } from "./queryOrigin";

import type { GroupingProducer } from "./grouping";
import { remoteResultId, type RemoteQueryPlan } from "./remoteQuery";
import type { SemanticQueryScope } from "./semanticQuery";
import type { BindingAction } from "./unifiedQuery";

import type { RawGraphPayload } from "@/entities/brain/model/graphologyBrain";

// A NamedQuery is anything that produces a result, the composable unit the set algebra operates
// over. Recursion is carried by references (`@handle` lowers to `byQueryResult`): a pipeline
// producer can consume any other query as input; a remote producer is a leaf.
export interface PipelineProducer {
  kind: "pipeline";
  source: Source;
  effectors: Effector[];
}

export interface RemoteProducer {
  kind: "remote";
  plan: RemoteQueryPlan;
}

// Source-agnostic semantic scoring over nodes already in the scene. Deliberately NOT a
// {@link RemoteProducer}: a sink names no source and fans out across every attached source with
// the `semantic` capability, yielding per-node scores rather than new nodes.
export interface SinkProducer {
  kind: "sink";
  /** The text scored against. For an anchored sink this is a display label. */
  text: string;
  threshold01: number;
  limit: number;
  scope: SemanticQueryScope;
}

export interface CompoundProducer {
  kind: "compound";
  op: "union";
  children: NamedQuery[];
  /** Max child queries to run at once when this compound producer executes. */
  concurrency?: number;
}

/** One group of a Dataset's notes: its central note, and the center its notes are nearest to (int8 base64, as the vault index keeps vectors). */
export interface NoteGroup {
  noteId: string;
  center: string;
}

/**
 * "Group by meaning" (#304): sorts a Dataset's notes into `count` groups and places one sink on each
 * group's central note. The sinks are queries of their own whose `parentId` is this query; they come,
 * change and go with it. `groups` is what the last run found. It is saved, so a restored Workspace or
 * an edited vault keeps its groups, and a new note joins the nearest one.
 */
export interface NoteGroupsProducer {
  kind: "noteGroups";
  /** The imported Dataset (its scene source id). */
  datasetId: string;
  count: number;
  groups?: NoteGroup[];
}

/**
 * A Grouping (`group by folder then community`, see `grouping.ts`) is its own arm, not a
 * pipeline: it computes a partition of the scene's nodes into Groups rather than a node set,
 * names no source and materializes nothing. Its membership is derived on read by
 * `features/scene/derivation/groupings`.
 */
export type Producer =
  | PipelineProducer
  | RemoteProducer
  | SinkProducer
  | CompoundProducer
  | GroupingProducer
  | NoteGroupsProducer;

/**
 * Does this producer's graph claim belong to `sourceId`? A remote producer names its
 * source in its plan; a compound's claim is its children's. Purely structural, so a
 * future producer shape just threads its source through these two places.
 */
export const producerReferencesSource = (producer: Producer, sourceId: string): boolean => {
  if (producer.kind === "remote") return producer.plan.sourceId === sourceId;
  if (producer.kind === "noteGroups") return producer.datasetId === sourceId;
  if (producer.kind === "compound") {
    return producer.children.some((child) => producerReferencesSource(child.producer, sourceId));
  }
  return false;
};

export interface NamedQuery {
  /** Stable internal id. Never shown, never typed — the durable identity. */
  id: string;
  /** The `@handle` atom: a stable, normalized reference token, assigned once and immutable. Rename `label`, not the handle. */
  handle: string;
  /** Editable display name. Free-text; never affects refs or result ids. */
  label?: string;
  /** Absent = enabled; false = user toggled off, must survive serialization and not re-materialize on restore. */
  enabled?: boolean;
  producer: Producer;
  /** Overrides the derived scheme in `resultIdForNamedQuery` for a collision-free per-query id. */
  resultId?: string;
  /** Explicit provenance id; when absent, provenance is inferred from `byQueryResult` refs in `producer.source`. Explicit wins. */
  parentId?: string;
  /** Who authored this query: "user" (default) or "system" (machinery). */
  origin?: "user" | "system";
  /**
   * Explicit layer kind; absent means derived from `origin`/`transient`/id-prefix (see `queryRole`).
   * `"group"` marks a Query folder (legacy stored name, see `QUERY_FOLDER_ROLE`), not a Grouping.
   * No `"hover"` role, that stays TanStack-only.
   */
  role?: "structural" | "selection" | "group" | "system-projection";
  /** The unified Active flag; serialization contract only, runtime wiring lives elsewhere. */
  active?: boolean;
  /**
   * Per-query label toggle (the `T` toggle). `true` puts a label binding on this query's
   * result (`selectActionBindings`); `false` also hides labels a descendant would draw
   * (`effectiveLabelsEnabled`); absent draws none of its own and blocks nothing. A user fetch
   * mints with `true` for a lookup, path or match; `load` and `expand` mint unlabelled
   * ({@link userQueryLabelsDefault}, #150).
   */
  labelsEnabled?: boolean;

  // Visual/appearance properties unified from ActionBinding
  action?: BindingAction;
  target?: "nodes" | "edges" | "both";
  transient?: boolean;
  params?: {
    color?: string;
    strength?: number;
    radius?: number;
    position?: { x: number; y: number; z: number };
    shell?: {
      radius01?: number;
      kp01?: number;
      kd01?: number;
    };
    hops?: number;
    mode?: string;
  };
}

/**
 * #58 (audit F02: after the first expand, 1 of 74 nodes had a label): the `labelsEnabled` a
 * USER-authored query mints with. A query that brings nodes into the scene (a remote lookup,
 * path or match) names them, so it mints with `true`. #150 (owner ruling 9) reverses that for
 * `expand`: a node's neighbours now open unlabelled too, alongside a whole-source `load` (both
 * are the result-sized label flood the 2026-07-24 label ruling bans, once a hairball has grown
 * a few expands deep). The per-query `T` toggle labels either, and a re-run keeps whatever the
 * user chose. A lens (pipeline) shows its own action; sinks and groups label through their
 * members. System queries never call this.
 *
 * The node menu's "Expand neighbours" mints its plan as a depth-1 `lookup`, not an `expand`
 * operation, so the operation-kind rule alone can't see it as an expand. That caller passes
 * `gesture: "expand"`, which forces the same unlabelled default regardless of the operation's
 * real kind, keeping this function the single source of truth for "does an expand open
 * labelled" (#150).
 */
export const userQueryLabelsDefault = (
  producer: Producer,
  gesture?: "expand",
): true | undefined => {
  if (gesture === "expand") return undefined;
  if (producer.kind !== "remote") return undefined;
  const { kind } = producer.plan.operation;
  // A load brings a whole Dataset; an expand brings a node's neighbours (owner, #150). Both open
  // unlabelled so the Scene stays readable; T labels them.
  return kind === "load" || kind === "expand" ? undefined : true;
};

/** Synthetic prefix keeping pipeline result keys out of the raw graph id space. */
export const NAMED_RESULT_PREFIX = "named:";

// The registry id a NamedQuery's run materializes under (and what a `byQueryResult` reference
// uses). Remote producers get the `named:remote:` scheme; everything else a stable synthetic id.
export const resultIdForNamedQuery = (nq: NamedQuery): string => {
  if (nq.resultId) return nq.resultId;
  const producer = nq.producer;
  if (producer.kind === "pipeline") return `${NAMED_RESULT_PREFIX}${nq.id}`;
  if (producer.kind === "compound") return `${NAMED_RESULT_PREFIX}${nq.id}`;
  if (producer.kind === "sink") return `${NAMED_RESULT_PREFIX}${nq.id}`;
  if (producer.kind === "grouping") return `${NAMED_RESULT_PREFIX}${nq.id}`;
  if (producer.kind === "noteGroups") return `${NAMED_RESULT_PREFIX}${nq.id}`;
  return remoteResultId(nq.id);
};

/** Normalize a handle the same way the store enforces uniqueness on. */
export const normalizeHandle = (handle: string): string =>
  handle.trim().toLowerCase().replace(/\s+/g, "");

// Derives a memorable default handle from free text: first few significant words, normalized,
// stop-words dropped (e.g. "who founded the company" -> "whofoundedcompany"); falls back to "query".
const STOP_WORDS = new Set([
  "the", "a", "an", "of", "to", "in", "on", "for", "and", "or", "is", "are",
  "was", "were", "it", "that", "this", "with", "by", "at",
]);

export const slugifyHandle = (text: string, maxWords = 3): string => {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const significant = words.filter((w) => !STOP_WORDS.has(w));
  const picked = (significant.length > 0 ? significant : words).slice(0, maxWords);
  const slug = picked.join("");
  return normalizeHandle(slug) || "query";
};

// Makes `base` unique against taken handles by suffixing `2`, `3`, ... so auto-assigned handles never collide.
export const uniqueHandle = (base: string, taken: ReadonlySet<string>): string => {
  const normalized = normalizeHandle(base) || "query";
  if (!taken.has(normalized)) return normalized;
  let n = 2;
  let candidate = `${normalized}${n}`;
  while (taken.has(candidate)) candidate = `${normalized}${++n}`;
  return candidate;
};


export interface StructuralMaterialization {
  sourceId: string;
  payload: RawGraphPayload;
}

// The run-lifecycle signal; lives in the ephemeral `queryRunStore`, not stored status. Survives
// only as input to `setStatus`, which routes it to markRunning/clearRunning then strips it.
export type QueryRunState = "running" | "done" | "error";

export interface NamedQueryStatus {
  count?: number;
  error?: string;
  // Structural query consolidated fields
  enabled?: boolean;
  answer?: string;
  /** The run's graph claims, one per source it spawned into; the payload the respawn path re-ingests on toggle-on. */
  materializations?: StructuralMaterialization[];
  /** A replacement definition awaits a successful rerun; cached payload stays live. */
  stale?: boolean;
}

// Write-side shape accepted by `setStatus`: the stored run-state-free status plus the optional
// lifecycle `state` that `setStatus` routes and strips.
export type NamedQueryStatusPatch = Partial<NamedQueryStatus> & {
  state?: QueryRunState;
};

// Shared completion derivation: a query is "done" once it has a defined `materializations` or
// `count` (presence, not truthiness/length: a 0-node completion or empty-materialization run IS
// done). Every reader must derive completion through this helper, not `state === "done"`.
export const statusIsDone = (status: NamedQueryStatus | undefined): boolean =>
  status?.materializations != null || status?.count != null;

/** Shared error derivation — an error was recorded on the status. */
export const statusHasError = (status: NamedQueryStatus | undefined): boolean =>
  status?.error != null;
