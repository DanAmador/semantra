import {
  useState,
  useMemo,
  useLayoutEffect,
  useCallback,
} from "react";

import {
  pillTokensBefore,
  wordAt,
  type Segment,
} from "../composerSegments";
import {
  slotHint,
  slotState,
  type ChunkSuggestion,
  type ComposerToken,
} from "../composerTokens";

interface UseComposerSuggestionsOptions {
  value: string;
  caret: number;
  segments: Segment[];
  /** Caret-free segmentation — a pill is a pill regardless of the caret. Read
   *  by `deletePillBefore` so deleting the space after a committed ref doesn't
   *  first demote it back to a gap (see `useComposerParseState`). */
  committedSegments: Segment[];
  applyChange: (nextValue: string, nextCaret: number) => void;
  selectorOnly?: boolean;
}

/** The committed-pill sequence left of the caret, handed to `suggestNextChunks` for slot reasoning. */
export type ComposerLeftTokens = ComposerToken[];

export const useComposerSuggestions = ({
  value,
  caret,
  segments,
  committedSegments,
  applyChange,
  selectorOnly = false,
}: UseComposerSuggestionsOptions) => {
  const [activeIndex, setActiveIndex] = useState(-1);

  const { start: wordStart, value: wordDraft } = useMemo(
    () => wordAt(value, caret),
    [value, caret]
  );

  const leftTokens = useMemo(
    () => pillTokensBefore(segments, wordStart),
    [segments, wordStart]
  );

  const leftKey = leftTokens.map((t) => t.text).join("|");

  const slots = useMemo(
    () => slotState(pillTokensBefore(segments, value.length)),
    [segments, value.length]
  );

  const hint = useMemo(
    () => slotHint(leftTokens, selectorOnly),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- leftKey identifies leftTokens
    [leftKey, selectorOnly]
  );

  useLayoutEffect(() => {
    setActiveIndex(-1);
  }, [wordDraft]);

  const commitSuggestion = useCallback((suggestion: ChunkSuggestion) => {
    const text = suggestion.token.text;
    const nextValue = value.slice(0, wordStart) + text + " " + value.slice(caret);
    applyChange(nextValue, wordStart + text.length + 1);
  }, [value, caret, wordStart, applyChange]);

  const deletePillBefore = useCallback((): boolean => {
    // Reads the caret-free view, not `segments`, or a caret-aware search would
    // find no pill (once the trailing space is deleted) and erode the id one
    // character at a time.
    const pill = committedSegments.find(
      (seg) => seg.kind === "pill" && seg.range[1] === caret
    );
    if (!pill) return false;
    const [start, end] = pill.range;
    applyChange(value.slice(0, start) + value.slice(end), start);
    return true;
  }, [committedSegments, caret, value, applyChange]);

  return {
    activeIndex,
    setActiveIndex,
    wordStart,
    wordDraft,
    leftTokens,
    leftKey,
    slots,
    hint,
    commitSuggestion,
    deletePillBefore,
  };
};
