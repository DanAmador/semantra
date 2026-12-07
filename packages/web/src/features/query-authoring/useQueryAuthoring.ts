import { type KeyboardEvent } from "react";

import type { QueryCommand } from "@/entities/query/command/queryCommand";

/**
 * Headless keyboard/run leaf for a text-first query surface: arrow navigation over ranked
 * candidates and Enter/Escape dispatch, generic in the candidate type.
 *
 * It owns no selection state. The caller passes `selection` and the hook reads and writes
 * that — because a surface whose candidate list changes shape asynchronously needs selection
 * keyed to a stable row identity rather than to a position (the command palette's remote
 * proposal row lands mid-list), and only the caller knows what a candidate's identity is.
 *
 * One consumer today: `CommandPalette` (the inline Query Composer used to share this and no
 * longer imports it). The generality that remains is the candidate type parameter and the
 * injected predicates, which the palette does use.
 */
export interface QueryAuthoringController<T> {
  selectedIndex: number;
  setSelectedIndex: (index: number) => void;
  onKeyDown: (event: KeyboardEvent) => void;
  /** Confirm a candidate (e.g. a row click). No-ops if it isn't runnable. */
  run: (candidate: T) => void;
}

export interface UseQueryAuthoringOptions<T> {
  /** Ranked candidates currently shown to the user. */
  candidates: T[];
  /** Commands a candidate would dispatch when confirmed. */
  getCommands: (candidate: T) => QueryCommand[];
  /** Whether a candidate can be confirmed right now (not disabled / not busy). */
  isRunnable: (candidate: T) => boolean;
  /** Dispatch + surface-specific side effects (close, keep-open, etc.). */
  onRun: (commands: QueryCommand[], candidate: T) => void;
  /** Optional Escape handler (the composer collapses; the palette ignores). */
  onEscape?: () => void;
  /**
   * The caller's selection, read and written by the arrow keys. Required: the hook keeps no
   * index of its own, so there is no second copy of the selection to drift from this one.
   */
  selection: { index: number; setIndex: (index: number) => void };
}

const nextRunnableIndex = <T,>(
  candidates: T[],
  current: number,
  direction: 1 | -1,
  isRunnable: (candidate: T) => boolean
): number => {
  if (candidates.length === 0) return 0;
  for (let offset = 1; offset <= candidates.length; offset += 1) {
    const next =
      (current + offset * direction + candidates.length) % candidates.length;
    const candidate = candidates[next];
    if (candidate !== undefined && isRunnable(candidate)) return next;
  }
  return current;
};

export const useQueryAuthoring = <T,>({
  candidates,
  getCommands,
  isRunnable,
  onRun,
  onEscape,
  selection,
}: UseQueryAuthoringOptions<T>): QueryAuthoringController<T> => {
  const { index: selectedIndex, setIndex: setSelectedIndex } = selection;

  const run = (candidate: T | undefined) => {
    if (candidate === undefined || !isRunnable(candidate)) return;
    const commands = getCommands(candidate);
    if (commands.length === 0) return;
    onRun(commands, candidate);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // Computed from this render's `selectedIndex` rather than through a functional update:
    // the controlled setter takes a plain index (as the public `setSelectedIndex` signature
    // has always declared), and a keydown handler always runs against a committed render.
    if (event.key === "ArrowDown" && candidates.length > 0) {
      event.preventDefault();
      setSelectedIndex(nextRunnableIndex(candidates, selectedIndex, 1, isRunnable));
      return;
    }
    if (event.key === "ArrowUp" && candidates.length > 0) {
      event.preventDefault();
      setSelectedIndex(nextRunnableIndex(candidates, selectedIndex, -1, isRunnable));
      return;
    }
    if (event.key === "Enter") {
      const candidate = candidates[selectedIndex];
      if (candidate !== undefined && isRunnable(candidate)) {
        event.preventDefault();
        run(candidate);
      }
      return;
    }
    if (event.key === "Escape" && onEscape) {
      event.preventDefault();
      onEscape();
    }
  };

  return {
    selectedIndex,
    setSelectedIndex,
    onKeyDown,
    run: (candidate: T) => run(candidate),
  };
};
