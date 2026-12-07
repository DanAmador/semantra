import { create } from "zustand";

import type { BlockStats } from "@/entities/query/model/blockStats";
import {
  makeSequenceId,
  type QueryBlock,
  type QuerySequence,
  type SequenceOrder,
} from "@/entities/query/model/querySequence";

/**
 * Sequences plus the single active position.
 *
 * This store exists so `serializeWorkspace` reads a projection of LIVE state,
 * exactly like every other field in that function. The previous design used a
 * module-level `let hydratedTours`, a sticky remnant of the last hydrate rather
 * than live state, which would have leaked the demo sequence into a stranger's
 * shared document on the 5-second autosave (`staticWorkspacePersistence.ts:43-57`).
 *
 * Imports only from `entities/query/model/**`. Nothing here may reach into
 * `@/features/*`, which would add a 12th tracked `entities -> features` inversion.
 */
export interface SequenceStoreState {
  sequences: QuerySequence[];
  /** A workspace may hold several sequences; exactly one is active at a time. */
  activeSequenceId?: string;
  /** Position within the active sequence. `null` means not positioned. */
  currentBlockIndex: number | null;

  /** Runtime ONLY, never serialized. See `BlockStats`. */
  statsByBlockId: Record<string, BlockStats>;
  /** Handles that failed to materialize on the last visit to a block. Runtime only. */
  failedHandlesByBlockId: Record<string, string[]>;
  /**
   * Kept so a saved Workspace round-trips unchanged (`timelineCollapsed?: true` in the doc,
   * scene-ux R13). Nothing on screen reads it since the timeline became a Panel; hydrate still sets
   * it. Not touched by `setSequences`: a hydrate sets it from the doc on its own line.
   */
  timelineCollapsed: boolean;
  setTimelineCollapsed: (collapsed: boolean) => void;

  setSequences: (sequences: QuerySequence[], activeSequenceId?: string) => void;
  /**
   * Add a block right AFTER the current one (at the end when the timeline is
   * not positioned) and make it current. This is what Capture does, always: it
   * never replaces the current block, which is `recaptureBlock`'s explicit job.
   *
   * After, not at the end: the visitor is looking at the current tile, and a
   * capture that landed past the far end of an overflowing strip appeared to do
   * nothing at all (or, worse, to have silently changed the tile they were on).
   */
  appendBlock: (block: QueryBlock, sequenceTitle?: string) => void;
  setActiveSequenceId: (id: string | undefined) => void;
  setCurrentBlockIndex: (index: number | null) => void;
  setBlockStats: (blockId: string, stats: BlockStats) => void;
  setBlockFailures: (blockId: string, handles: string[]) => void;
  /**
   * Rename a block, in whichever sequence holds it.
   *
   * Deliberately NOT scoped to the active sequence: the thumbnail context menu can
   * target any block, and renaming must never move the scene (rule 1). A blank
   * label CLEARS the field rather than storing "", because `undefined` is the only
   * state `BlockThumbnail`'s `Block N` fallback recognizes, and an empty string
   * would persist into the workspace doc as a real value.
   */
  setBlockLabel: (blockId: string, label: string) => void;
  /**
   * Remove a block, in whichever sequence holds it (same non-scoping rule as
   * `setBlockLabel`). See the inline comment on `currentBlockIndex` handling
   * for the rule chosen when the removed block is the current one.
   */
  removeBlock: (blockId: string) => void;
  /**
   * Replace what a block declares, preserving its `id` and `label`. A block IS
   * its enables list, so this is "edit" in the only sense that applies. Never
   * touches `currentBlockIndex` and never reconciles the scene: recapturing is
   * editorial, exactly like `setBlockLabel`.
   */
  recaptureBlock: (blockId: string, enables: string[]) => void;
  /**
   * Swap a block with its left or right neighbor, in whichever sequence holds
   * it. A no-op past either end, not an error.
   */
  moveBlock: (blockId: string, direction: "left" | "right") => void;
  /**
   * Replace one sequence in place (or remove it, given `null`), touching nothing
   * else. Exists for upgrading a stored copy of a SHIPPED sequence (the demo
   * tour): `setSequences` would wipe every sequence's runtime stats and the
   * current position, which an additive upgrade must never do.
   *
   * - Every other sequence, and its stats, is left exactly as it was.
   * - Runtime stats and failures survive only for blocks carried over with the
   *   same `enables`; a changed or vanished block's observations are dropped.
   * - An active replaced sequence stays active under its new id (or the first
   *   remaining sequence, if removed) and is unpositioned, because its blocks
   *   moved under the index. With `keepPosition` it stays on the block it stood
   *   on, found by id (unpositioned when that block is gone): what Undo and Redo
   *   of a hand edit need, since they leave the Scene as it is.
   */
  replaceSequence: (sequenceId: string, next: QuerySequence | null, options?: { keepPosition?: boolean }) => void;
  /** Give a sequence its order back, or take it away (undo and redo do this); its steps are left as they are. */
  setSequenceOrder: (sequenceId: string, order: SequenceOrder | undefined) => void;
  /**
   * Append one sequence, touching nothing else: the additive way to add a
   * shipped sequence (the demo tour) to a visitor's workspace. `setSequences`
   * would wipe every existing sequence's runtime counts and failures.
   *
   * A no-op when the id is already present. `activate` makes it active and
   * unpositioned, exactly like `setActiveSequenceId`: the position is an index
   * into the ACTIVE sequence, so it cannot carry over.
   */
  addSequence: (sequence: QuerySequence, options?: { activate?: boolean }) => void;
  clear: () => void;
}

const DEFAULT_SEQUENCE_TITLE = "Untitled sequence";

/**
 * The sequence with `patch` applied and its order dropped: a step edited by hand (captured, renamed,
 * moved, recaptured, deleted) makes an ordered Timeline a manual one, since the data would otherwise
 * overwrite the edit.
 */
const edited = (sequence: QuerySequence, patch: Partial<QuerySequence>): QuerySequence => {
  const { order: _dropped, ...rest } = sequence;
  return { ...rest, ...patch };
};

/** Pure read of the active sequence. Exported for selectors, hydration, and tests. */
export const activeSequenceOf = (
  state: Pick<SequenceStoreState, "sequences" | "activeSequenceId">,
): QuerySequence | undefined =>
  state.sequences.find((sequence) => sequence.id === state.activeSequenceId);

/**
 * Does the Timeline Panel have anything to show? Drives the reserved band height,
 * which must be zero when nobody is using sequences so no Scene is lost.
 */
export const selectHasActiveSequence = (state: SequenceStoreState): boolean =>
  (activeSequenceOf(state)?.blocks.length ?? 0) > 0;

/**
 * The block the scene is currently positioned on, if any.
 *
 * `currentBlockIndex` is an INDEX, so it can outlive the block it pointed at
 * (delete/reorder both shift it). Resolving through the live blocks array here
 * means every consumer gets `undefined` rather than a stale block, instead of
 * each one re-deriving the lookup and getting the guard subtly wrong.
 */
export const selectCurrentBlock = (
  state: Pick<
    SequenceStoreState,
    "sequences" | "activeSequenceId" | "currentBlockIndex"
  >,
): QueryBlock | undefined => {
  if (state.currentBlockIndex === null) return undefined;
  return activeSequenceOf(state)?.blocks[state.currentBlockIndex];
};

export const useSequenceStore = create<SequenceStoreState>((set) => ({
  sequences: [],
  activeSequenceId: undefined,
  currentBlockIndex: null,
  statsByBlockId: {},
  failedHandlesByBlockId: {},
  timelineCollapsed: false,

  setTimelineCollapsed: (collapsed) => set({ timelineCollapsed: collapsed }),

  setSequences: (sequences, activeSequenceId) =>
    set({
      sequences,
      // A dangling active id from an edited doc must not leave the workspace with
      // sequences but nothing active.
      activeSequenceId:
        activeSequenceId && sequences.some((s) => s.id === activeSequenceId)
          ? activeSequenceId
          : sequences[0]?.id,
      // Runtime observations belong to the session that made them, not the doc.
      currentBlockIndex: null,
      statsByBlockId: {},
      failedHandlesByBlockId: {},
    }),

  appendBlock: (block, sequenceTitle) =>
    set((state) => {
      const active = activeSequenceOf(state);
      if (!active) {
        // With no active sequence, capture CREATES one and makes it active. The
        // first capture is how a sequence comes into existence; demanding an empty
        // container first is ceremony with no payoff.
        const created: QuerySequence = {
          id: makeSequenceId(),
          title: sequenceTitle ?? DEFAULT_SEQUENCE_TITLE,
          blocks: [block],
        };
        return {
          sequences: [...state.sequences, created],
          activeSequenceId: created.id,
          currentBlockIndex: 0,
        };
      }
      // `currentBlockIndex` can outlive its block (see `selectCurrentBlock`), so
      // it is clamped: a stale index past the end simply appends.
      const insertAt =
        state.currentBlockIndex === null
          ? active.blocks.length
          : Math.min(state.currentBlockIndex + 1, active.blocks.length);
      const blocks = [
        ...active.blocks.slice(0, insertAt),
        block,
        ...active.blocks.slice(insertAt),
      ];
      return {
        // A capture into an ordered Timeline is a hand edit like any other: it drops the order,
        // or the next refresh would work the steps out from the data alone and lose the capture.
        sequences: state.sequences.map((s) => (s.id === active.id ? edited(s, { blocks }) : s)),
        currentBlockIndex: insertAt,
      };
    }),

  setActiveSequenceId: (id) => set({ activeSequenceId: id, currentBlockIndex: null }),
  setCurrentBlockIndex: (index) => set({ currentBlockIndex: index }),

  setBlockStats: (blockId, stats) =>
    set((state) => ({ statsByBlockId: { ...state.statsByBlockId, [blockId]: stats } })),

  setBlockFailures: (blockId, handles) =>
    set((state) => ({
      failedHandlesByBlockId: { ...state.failedHandlesByBlockId, [blockId]: handles },
    })),

  setBlockLabel: (blockId, label) =>
    set((state) => {
      const trimmed = label.trim();
      return {
        sequences: state.sequences.map((sequence) => {
          if (!sequence.blocks.some((b) => b.id === blockId)) return sequence;
          return edited(sequence, {
            blocks: sequence.blocks.map((b) => {
              if (b.id !== blockId) return b;
              // Omit the key entirely rather than writing undefined, so the
              // serialized doc never carries a dangling `label` field.
              const { label: _dropped, ...rest } = b;
              return trimmed ? { ...rest, label: trimmed } : rest;
            }),
          });
        }),
      };
    }),

  removeBlock: (blockId) =>
    set((state) => {
      const sequence = state.sequences.find((s) => s.blocks.some((b) => b.id === blockId));
      if (!sequence) return {};
      const removedIndex = sequence.blocks.findIndex((b) => b.id === blockId);
      const blocks = sequence.blocks.filter((b) => b.id !== blockId);

      // currentBlockIndex only means anything relative to the ACTIVE sequence;
      // a removal elsewhere must not touch it, even if the numbers coincide.
      const isActive = sequence.id === state.activeSequenceId;
      let currentBlockIndex = state.currentBlockIndex;
      if (isActive && currentBlockIndex !== null) {
        if (removedIndex < currentBlockIndex) {
          // A block before the current one shifted everything after it down
          // by one; follow the same block to its new position.
          currentBlockIndex = currentBlockIndex - 1;
        } else if (removedIndex === currentBlockIndex) {
          // Removing the block the visitor is standing on. Rule: land one
          // step back (index - 1), because "go back to where you came from"
          // is a more useful default than stranding the visitor with no
          // current block at all. When the removed block was first, there is
          // no previous block, so land on whatever now occupies index 0 (the
          // block that shifted up to take its place). When nothing is left,
          // there is nowhere to land: null (the zero-block case below).
          currentBlockIndex = blocks.length === 0 ? null : Math.max(0, removedIndex - 1);
        }
        // removedIndex > currentBlockIndex: unaffected, unchanged.
      }

      return {
        sequences: state.sequences.map((s) => (s.id === sequence.id ? edited(s, { blocks }) : s)),
        ...(isActive ? { currentBlockIndex } : {}),
      };
    }),

  recaptureBlock: (blockId, enables) =>
    set((state) => ({
      sequences: state.sequences.map((sequence) => {
        if (!sequence.blocks.some((b) => b.id === blockId)) return sequence;
        return edited(sequence, {
          blocks: sequence.blocks.map((b) => (b.id === blockId ? { ...b, enables } : b)),
        });
      }),
    })),

  moveBlock: (blockId, direction) =>
    set((state) => {
      const sequence = state.sequences.find((s) => s.blocks.some((b) => b.id === blockId));
      if (!sequence) return {};
      const index = sequence.blocks.findIndex((b) => b.id === blockId);
      const targetIndex = direction === "left" ? index - 1 : index + 1;
      // No-op at either end, not an error: Move left on the first block or
      // Move right on the last has nothing to swap with.
      if (targetIndex < 0 || targetIndex >= sequence.blocks.length) return {};

      const blocks = [...sequence.blocks];
      const moved = blocks[index]!;
      blocks[index] = blocks[targetIndex]!;
      blocks[targetIndex] = moved;

      // currentBlockIndex only means anything relative to the ACTIVE sequence.
      const isActive = sequence.id === state.activeSequenceId;
      let currentBlockIndex = state.currentBlockIndex;
      if (isActive && currentBlockIndex !== null) {
        if (currentBlockIndex === index) {
          // The moved block IS current: follow it to its new position.
          currentBlockIndex = targetIndex;
        } else if (currentBlockIndex === targetIndex) {
          // Another block moved across the current one: the current block
          // was displaced to the mover's old slot.
          currentBlockIndex = index;
        }
      }

      return {
        sequences: state.sequences.map((s) => (s.id === sequence.id ? edited(s, { blocks }) : s)),
        ...(isActive ? { currentBlockIndex } : {}),
      };
    }),

  replaceSequence: (sequenceId, next, options) =>
    set((state) => {
      const index = state.sequences.findIndex((s) => s.id === sequenceId);
      if (index === -1) return {};
      const previous = state.sequences[index]!;

      const sequences =
        next === null
          ? state.sequences.filter((_, i) => i !== index)
          : state.sequences.map((s, i) => (i === index ? next : s));

      const carried = new Map((next?.blocks ?? []).map((b) => [b.id, b]));
      const sameEnables = (a: readonly string[], b: readonly string[]) =>
        a.length === b.length && a.every((handle, i) => handle === b[i]);
      const statsByBlockId = { ...state.statsByBlockId };
      const failedHandlesByBlockId = { ...state.failedHandlesByBlockId };
      for (const block of previous.blocks) {
        const kept = carried.get(block.id);
        if (kept && sameEnables(kept.enables, block.enables)) continue;
        delete statsByBlockId[block.id];
        delete failedHandlesByBlockId[block.id];
      }

      const wasActive = state.activeSequenceId === sequenceId;
      const standing = state.currentBlockIndex === null ? undefined : previous.blocks[state.currentBlockIndex]?.id;
      const kept = options?.keepPosition && next && standing !== undefined ? next.blocks.findIndex((b) => b.id === standing) : -1;
      return {
        sequences,
        statsByBlockId,
        failedHandlesByBlockId,
        ...(wasActive
          ? { activeSequenceId: next?.id ?? sequences[0]?.id, currentBlockIndex: kept === -1 ? null : kept }
          : {}),
      };
    }),

  setSequenceOrder: (sequenceId, order) =>
    set((state) => ({
      sequences: state.sequences.map((s) => {
        if (s.id !== sequenceId) return s;
        const { order: _previous, ...rest } = s;
        return order ? { ...rest, order } : rest;
      }),
    })),

  addSequence: (sequence, options) =>
    set((state) => {
      if (state.sequences.some((s) => s.id === sequence.id)) return {};
      return {
        sequences: [...state.sequences, sequence],
        ...(options?.activate
          ? { activeSequenceId: sequence.id, currentBlockIndex: null }
          : {}),
      };
    }),

  clear: () =>
    set({
      sequences: [],
      activeSequenceId: undefined,
      currentBlockIndex: null,
      statsByBlockId: {},
      failedHandlesByBlockId: {},
      timelineCollapsed: false,
    }),
}));
