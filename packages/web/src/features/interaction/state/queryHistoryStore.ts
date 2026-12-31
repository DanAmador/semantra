import { toast } from "sonner";
import { create } from "zustand";

import { groupingSpecKey, paintsNodes, sameFold, sameGroupColors } from "@/entities/query/model/grouping";
import { isLiveGrouping } from "@/entities/query/model/groupingIds";
import type { NamedQuery, NamedQueryStatus } from "@/entities/query/model/namedQuery";
import { sameNoteGroups } from "@/entities/query/model/noteGroups";
import { isSerializableQuery, isUserQuery, queryRole } from "@/entities/query/model/queryOrigin";
import { timelineOfHide, type QuerySequence } from "@/entities/query/model/querySequence";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { useSequenceStore } from "@/entities/query/store/sequenceStore";
import { useSourceBindingStore } from "@/entities/source/sourceBindingStore";
import {
  applyQuerySnapshot,
  captureQueryAtRest,
  type QueryAtRest,
  type QueryTarget,
} from "@/features/interaction/lib/applyQuerySnapshot";
import { foldStepText, liveGroupName } from "@/features/interaction/lib/foldStepText";
import {
  __resetRecordingFenceForTest,
  isRecordingFenced,
  setFlushBeforeFence,
  withRecordingFenced,
} from "@/features/interaction/state/recordingFence";
import { isBlockFramingActive } from "@/features/scene/camera/resultFraming";

/** Bounded per #74's spec ("e.g. 50"). */
export const QUERY_HISTORY_LIMIT = 50;

/** One query's part in a step. `undefined` on a side means the query did not exist there. */
export interface QueryChange {
  id: string;
  before: QueryAtRest | undefined;
  after: QueryAtRest | undefined;
}

/** An ordered Timeline's part in a step: made, removed, given up to manual (`before` had an order, `after` has none), or switched between Grow and One step. */
export interface SequenceChange {
  id: string;
  before: QuerySequence | undefined;
  after: QuerySequence | undefined;
}

/**
 * One user action. A step names exactly the queries it changed, so undo touches
 * only those (never the rest of the scene) and the toast names what really
 * changed rather than guessing. Sequences are not tracked, except that an ordered Timeline's
 * making and its dropping to manual are steps (`sequences`).
 */
export interface QueryHistoryEntry {
  changes: QueryChange[];
  sequences?: SequenceChange[];
}

interface QueryHistoryState {
  /** Steps that can be undone; most recent last. */
  past: QueryHistoryEntry[];
  /** Steps that were undone and can be redone; most recently undone last. */
  future: QueryHistoryEntry[];
  /** An undo or redo is still restoring results. Further presses are ignored until it settles. */
  busy: boolean;
}

/**
 * Undo/redo over the named-query set (#74), as a module that watches
 * `useNamedQueryStore` instead of instrumenting call sites: every add, toggle
 * and delete already goes through that one list (the single lever).
 */
export const useQueryHistoryStore = create<QueryHistoryState>(() => ({
  past: [],
  future: [],
  busy: false,
}));

/**
 * The queries undo tracks: the ones the user made and sees as their own rows.
 *
 * Base guard (the same three conjuncts as `querySequence.ts`'s
 * `capturableHandles` and `useTourSnapshot.ts`, without their enabled filter,
 * since a switched-off query is still the user's): `isSerializableQuery` drops
 * everything `transient` (collapse, cleanup, the composer preview), `isUserQuery`
 * drops `origin: "system"`, and `queryRole === "structural"` drops the
 * `selection:current` row, which claims `origin: "user"` and so slips past
 * `isUserQuery` alone.
 *
 * One addition: a hide the user made with `H` or "Hide" (`origin: "user"`,
 * `action: "hide"`). It carries `role: "selection"`, so the base guard would
 * skip it, but #74 exists so people are "brave about expanding and hiding", and
 * an H that Cmd+Z cannot take back defeats that. Kind visibility toggles
 * (`kind-hide:`) are `origin: "system"` and stay out.
 *
 * Another: the live Group by (scene-chrome R21). It is `origin: "system"` (one of Scene Queries'
 * automatic rows, not a query the person made), but it is how the user grouped the Scene, so
 * picking another key is a step.
 */
export const isUndoableQuery = (query: NamedQuery): boolean =>
  isSerializableQuery(query) &&
  (isLiveGrouping(query) ||
    (isUserQuery(query) &&
      (queryRole(query) === "structural" || (query.origin === "user" && query.action === "hide"))));

const isEnabled = (query: { enabled?: boolean }): boolean => query.enabled !== false;

interface QueryListState {
  queries: readonly NamedQuery[];
  status: Readonly<Record<string, NamedQueryStatus>>;
}

/** Whether a "Group by meaning" has another number or other groups, so other sinks. */
const recounted = (before: NamedQuery, after: NamedQuery): boolean =>
  before.producer.kind === "noteGroups" &&
  after.producer.kind === "noteGroups" &&
  !sameNoteGroups(before.producer, after.producer);

/**
 * Whether a Grouping line now sorts by something else: its keys or its scope changed (#211: any
 * key picked on the line). Its
 * switches, the legend's eye and its label are not what it sorts by, and stay out.
 */
const regrouped = (before: NamedQuery, after: NamedQuery): boolean =>
  before.producer.kind === "grouping" &&
  after.producer.kind === "grouping" &&
  groupingSpecKey(before.producer) !== groupingSpecKey(after.producer);

/** Whether a Grouping line's "Colour nodes" now reads the other way: a step of its own. */
const repainted = (before: NamedQuery, after: NamedQuery): boolean =>
  before.producer.kind === "grouping" &&
  after.producer.kind === "grouping" &&
  paintsNodes(before.producer) !== paintsNodes(after.producer);

/** Whether a Grouping line gave its Groups other colours (the Legend's picker and row menu): a step of its own. */
const recoloured = (before: NamedQuery, after: NamedQuery): boolean =>
  before.producer.kind === "grouping" &&
  after.producer.kind === "grouping" &&
  !sameGroupColors(before.producer, after.producer);

/** Whether a Grouping line now folds its Groups differently (its `fold`, set by Collapse, Expand or a Group's own fold): a step of its own. */
const refolded = (before: NamedQuery, after: NamedQuery): boolean =>
  before.producer.kind === "grouping" &&
  after.producer.kind === "grouping" &&
  !sameFold(before.producer.fold, after.producer.fold);

/**
 * What the user can see changed between two states of the list: undoable queries
 * that appeared, disappeared, or were switched on or off, and Grouping lines that
 * now sort by other keys, colour their nodes the other way, give Groups other colours
 * or fold their Groups differently, and a "Group by meaning" with another number or other groups.
 * Everything else (labels, `active`, selection stamps, statuses) is not a step.
 */
const diffUndoable = (start: QueryListState, end: QueryListState, isTimelineHide: (id: string) => boolean): QueryChange[] => {
  const startById = new Map(start.queries.map((query) => [query.id, query]));
  const endById = new Map(end.queries.map((query) => [query.id, query]));
  const changes: QueryChange[] = [];

  for (const before of start.queries) {
    if (!isUndoableQuery(before)) continue;
    const after = endById.get(before.id);
    if (!after) {
      changes.push({ id: before.id, before: captureQueryAtRest(before, start.status), after: undefined });
    } else if (
      isUndoableQuery(after) &&
      (isEnabled(before) !== isEnabled(after) ||
        recounted(before, after) ||
        regrouped(before, after) ||
        repainted(before, after) ||
        recoloured(before, after) ||
        refolded(before, after))
    ) {
      changes.push({
        id: before.id,
        before: captureQueryAtRest(before, start.status),
        after: captureQueryAtRest(after, end.status),
      });
    }
  }

  for (const after of end.queries) {
    if (!isUndoableQuery(after) || startById.has(after.id)) continue;
    // Arriving switched off changes nothing on screen. The demo tour installs its
    // beats this way; undoing that would silently strip the tour. A new ordered Timeline's hides
    // arrive off too, but they are part of the Timeline's making.
    if (!isEnabled(after) && !isTimelineHide(after.id)) continue;
    changes.push({ id: after.id, before: undefined, after: captureQueryAtRest(after, end.status) });
  }

  return changes;
};

/** The ordered Timelines that were made, removed or lost their order between two states of the sequences. */
const diffSequences = (before: readonly QuerySequence[], after: readonly QuerySequence[]): SequenceChange[] => {
  const changes: SequenceChange[] = [];
  for (const id of new Set([...before, ...after].map((sequence) => sequence.id))) {
    const [was, now] = [before.find((sequence) => sequence.id === id), after.find((sequence) => sequence.id === id)];
    if (Boolean(was?.order) !== Boolean(now?.order) || (was?.order?.mode ?? "grow") !== (now?.order?.mode ?? "grow")) changes.push({ id, before: was, after: now });
  }
  return changes;
};

// --- Recording ----------------------------------------------------------------
//
// Coalescing: every list change in one synchronous run (up to the next microtask)
// is ONE step, diffed from the state before the first change to the state after
// the last. That covers every multi-mutation action traced for #74 without
// touching its call site: a compound delete (`deleteQueryRow` loops
// `removeQueryRow`), E on several nodes (`expandNodesBatched` fires each expand's
// `upsert` before any await), a one-Enter lookup (one `upsert`; its run only
// writes status), and the composer preview (created, then made transient in the
// same tick, so it is never seen as a user query). An explicit transaction
// wrapper would have needed edits in files other lanes own
// (`sequencePlayer.ts`, `runQueryCommand.ts`, selection) and would have missed
// the next call site nobody wraps.
//
// The one multi-step action that spans real awaits is a timeline block visit
// (`goToBlock` awaits a respawn or fetch per query). A visit is navigation, like
// turning a slide: it is not a step. Cmd+Z after `]` undoes the user's last edit,
// `[` goes back a block, and a tour's staging can never be rewound by Cmd+Z.
// Steps are per-query deltas, not whole-list snapshots, so skipping a visit never
// makes a later undo revert the visit.

interface Batch extends QueryListState {
  sequences: readonly QuerySequence[];
  activeSequenceId?: string;
  token: number;
  /** A change landed while a timeline block was reconciling. */
  navigation: boolean;
  /** The attached sources were emptied: a workspace is being replaced. */
  workspaceReset: boolean;
}

let batch: Batch | null = null;
let batchToken = 0;
let workspaceResetThisTick = false;

/**
 * Closes the open batch now: records it as a step, or drops it when it was a
 * timeline visit or a workspace being replaced. Runs on its own a microtask
 * after the batch opened; undo, redo and the replay fence call it first so a
 * user's last change is never merged with, or lost behind, a replay.
 */
const flushPendingChanges = (): void => {
  const closing = batch;
  batch = null;
  if (!closing || closing.navigation || closing.workspaceReset) return;
  // The Timeline that was active goes last: Undo makes each one it adds back active in turn, so that one ends active.
  const wasActive = (change: SequenceChange) => Number(change.id === closing.activeSequenceId);
  const sequences = diffSequences(closing.sequences, useSequenceStore.getState().sequences).sort((a, b) => wasActive(a) - wasActive(b));
  const changes = diffUndoable(closing, useNamedQueryStore.getState(), (id) =>
    sequences.some((change) => timelineOfHide(id) === change.id),
  );
  if (changes.length === 0 && sequences.length === 0) return;
  useQueryHistoryStore.setState((state) => ({
    past: [...state.past, { changes, ...(sequences.length > 0 ? { sequences } : {}) }].slice(-QUERY_HISTORY_LIMIT),
    // A genuine new action invalidates whatever was undone before it.
    future: [],
  }));
};

/** The open batch, or a new one that starts from the state before the change that opened it. */
const openBatch = (queries: QueryListState, { sequences, activeSequenceId }: Pick<Batch, "sequences" | "activeSequenceId">): Batch => {
  if (batch) return batch;
  const token = ++batchToken;
  batch = { ...queries, sequences, activeSequenceId, token, navigation: false, workspaceReset: workspaceResetThisTick };
  queueMicrotask(() => {
    if (batch?.token === token) flushPendingChanges();
  });
  return batch;
};

useNamedQueryStore.subscribe((state, prev) => {
  if (state.queries === prev.queries || isRecordingFenced()) return;
  const open = openBatch({ queries: prev.queries, status: prev.status }, useSequenceStore.getState());
  if (isBlockFramingActive()) open.navigation = true;
});

// Only an ordered Timeline's making or dropping is read from the sequences (`diffSequences`), but any
// change to them can be the first of a batch, so it opens one from the state before it.
useSequenceStore.subscribe((state, prev) => {
  if (state.sequences === prev.sequences || isRecordingFenced()) return;
  const queries = useNamedQueryStore.getState();
  openBatch({ queries: queries.queries, status: queries.status }, prev);
});

// `hydrateWorkspace` (a shared link, a restored autosave, "Start fresh") empties
// the attached sources, then replaces the whole query list, in one tick. Steps
// from the old workspace would restore queries whose source is gone, and the
// load itself is a starting point, not something to undo.
useSourceBindingStore.subscribe((state, prev) => {
  if (state.attachedSources === prev.attachedSources || state.attachedSources.size > 0) return;
  useQueryHistoryStore.setState({ past: [], future: [] });
  if (batch) batch.workspaceReset = true;
  workspaceResetThisTick = true;
  queueMicrotask(() => {
    workspaceResetThisTick = false;
  });
});

setFlushBeforeFence(flushPendingChanges);

/** Test-only: forget every step and any open batch. */
export const __resetQueryHistoryForTest = (): void => {
  batch = null;
  __resetRecordingFenceForTest();
  workspaceResetThisTick = false;
  useQueryHistoryStore.setState({ past: [], future: [], busy: false });
};

// --- Undo / redo --------------------------------------------------------------

const EMPTY_TOAST_ID = "query-history-empty";
const BUSY_TOAST_ID = "query-history-busy";

/**
 * A step that only moved a Grouping line's fold reads as the fold it was ("collapse a layer",
 * "expand src"), not as the line's label, which would call every fold "group by folder" (090).
 */
const foldWords = (change: QueryChange): string | null => {
  const before = change.before?.query;
  const after = change.after?.query;
  if (before?.producer.kind !== "grouping" || after?.producer.kind !== "grouping") return null;
  if (!refolded(before, after) || regrouped(before, after) || repainted(before, after) || recoloured(before, after)) return null;
  if (isEnabled(before) !== isEnabled(after)) return null;
  return foldStepText(before.producer.fold, after.producer.fold, liveGroupName);
};

const titleOf = (change: QueryChange): string => {
  const query = (change.before ?? change.after)?.query;
  return foldWords(change) ?? query?.label ?? query?.handle ?? "query";
};

/**
 * What a step is called by: not the sinks of a "Group by meaning" it has too, nor the grouping
 * that only made way for another ("group by folder", not "Group by meaning, plus 7 more").
 */
const namedChanges = (changes: readonly QueryChange[]): readonly QueryChange[] => {
  const kindOf = (change: QueryChange) => (change.after ?? change.before)?.query.producer.kind;
  const isOnAfter = (change: QueryChange) => change.after !== undefined && isEnabled(change.after.query);
  const groupings = changes.filter((change) => kindOf(change) === "noteGroups" || kindOf(change) === "grouping");
  const meaningIds = new Set(groupings.filter((change) => kindOf(change) === "noteGroups").map(({ id }) => id));
  if (meaningIds.size === 0) return changes;
  const chosen = groupings.find(isOnAfter);
  return changes.filter((change) => {
    if (groupings.includes(change)) return !chosen || change === chosen;
    return !meaningIds.has((change.after ?? change.before)?.query.parentId ?? "");
  });
};

const describeStep = (entry: QueryHistoryEntry): string => {
  const timeline = entry.sequences?.at(-1);
  if (timeline) return `Timeline ${(timeline.before ?? timeline.after)?.title ?? ""}`.trim();
  const [first, ...rest] = namedChanges(entry.changes);
  const title = first ? titleOf(first) : "query";
  return rest.length === 0 ? title : `${title}, plus ${rest.length} more`;
};

const liveAtRest = (id: string): QueryAtRest | undefined => {
  const { queries, status } = useNamedQueryStore.getState();
  const query = queries.find((candidate) => candidate.id === id);
  return query ? captureQueryAtRest(query, status) : undefined;
};

const liveSequence = (id: string): QuerySequence | undefined =>
  useSequenceStore.getState().sequences.find((sequence) => sequence.id === id);

type Direction = "undo" | "redo";

const step = async (direction: Direction): Promise<boolean> => {
  if (useQueryHistoryStore.getState().busy) {
    toast("Still restoring the last step", { id: BUSY_TOAST_ID });
    return false;
  }
  flushPendingChanges();

  const { past, future } = useQueryHistoryStore.getState();
  const entry = (direction === "undo" ? past : future).at(-1);
  if (!entry) {
    toast(direction === "undo" ? "Nothing to undo" : "Nothing to redo", { id: EMPTY_TOAST_ID });
    return false;
  }

  // Re-read the side being left from the live store, so the opposite step
  // restores what is on screen now: a result that landed after the step was
  // recorded then comes back from cache instead of being fetched again.
  const sequences: SequenceChange[] = (entry.sequences ?? []).map((change) =>
    direction === "undo"
      ? { ...change, after: liveSequence(change.id) ?? change.after }
      : { ...change, before: liveSequence(change.id) ?? change.before },
  );
  const sequenceTarget = (change: SequenceChange) => (direction === "undo" ? change.before : change.after);
  // A Timeline that goes takes every hide query it has now, including the ones its steps gained after it was made.
  const strays = sequences
    .filter((change) => !sequenceTarget(change))
    .flatMap((change) => useNamedQueryStore.getState().queries.filter((query) => timelineOfHide(query.id) === change.id))
    .filter((query) => !entry.changes.some((change) => change.id === query.id))
    .map((query): QueryChange => ({ id: query.id, before: undefined, after: liveAtRest(query.id) }));
  const refreshed: QueryHistoryEntry = {
    ...(sequences.length > 0 ? { sequences } : {}),
    changes: [...entry.changes, ...strays].map((change) =>
      direction === "undo"
        ? { ...change, after: change.after && (liveAtRest(change.id) ?? change.after) }
        : { ...change, before: change.before && (liveAtRest(change.id) ?? change.before) },
    ),
  };
  // A Timeline brought back is unpositioned, so its hide queries come back off, however they stood when it went.
  const bringBack = sequences.filter((change) => sequenceTarget(change) && !liveSequence(change.id));
  const targets: QueryTarget[] = refreshed.changes.map((change) => {
    const state = direction === "undo" ? change.before : change.after;
    const owner = timelineOfHide(change.id);
    const off = owner !== undefined && bringBack.some((back) => back.id === owner);
    return { id: change.id, state: state && off ? { ...state, query: { ...state.query, enabled: false } } : state };
  });

  // Move the step across BEFORE anything awaits, and mark busy: a second press
  // arriving mid-restore sees the new stacks and is refused, instead of
  // re-reading the same step and replaying it twice.
  useQueryHistoryStore.setState((state) =>
    direction === "undo"
      ? { busy: true, past: state.past.slice(0, -1), future: [...state.future, refreshed].slice(-QUERY_HISTORY_LIMIT) }
      : { busy: true, future: state.future.slice(0, -1), past: [...state.past, refreshed].slice(-QUERY_HISTORY_LIMIT) },
  );

  try {
    withRecordingFenced(() => {
      for (const change of sequences) {
        const target = sequenceTarget(change);
        const { addSequence, replaceSequence } = useSequenceStore.getState();
        if (!target) replaceSequence(change.id, null);
        else if (!liveSequence(change.id)) addSequence(target, { activate: true });
        // The whole Timeline as it was recorded on that side (its blocks and its order), so a hand
        // edit's Undo brings back the steps' enables and labels, its Redo brings the edit back, and a
        // switch of mode brings back the steps it rewrote. The Panel stays on its step.
        else replaceSequence(change.id, target, { keepPosition: true });
      }
    });
    const restored = applyQuerySnapshot(targets, { mutate: withRecordingFenced });
    toast(`${direction === "undo" ? "Undid" : "Redid"}: ${describeStep(refreshed)}`, {
      action: {
        label: direction === "undo" ? "Redo" : "Undo",
        onClick: () => {
          void (direction === "undo" ? redo() : undo());
        },
      },
    });
    await restored;
  } finally {
    useQueryHistoryStore.setState({ busy: false });
  }
  return true;
};

/** Steps back one user action. Resolves `false` when there is nothing to undo or a step is still restoring. */
export const undo = (): Promise<boolean> => step("undo");

/** Undo a notice's step only while that query is still in the latest step. */
export const undoIfLatest = (queryId: string): Promise<boolean> => {
  flushPendingChanges();
  const latest = useQueryHistoryStore.getState().past.at(-1);
  if (!latest?.changes.some((change) => change.id === queryId && !change.before && change.after)) {
    toast("That hide is no longer the latest step");
    return Promise.resolve(false);
  }
  return undo();
};

/** The redo counterpart of {@link undo}. */
export const redo = (): Promise<boolean> => step("redo");

/** Whether an Undo button can step back now: there is a step, and none is still restoring. */
export const selectCanUndo = (state: QueryHistoryState): boolean => state.past.length > 0 && !state.busy;
