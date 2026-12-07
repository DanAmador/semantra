import { useMemo } from "react";

import { suggestNextChunks, type ChunkSuggestion } from "./composerTokens";
import type { ComposerLeftTokens } from "./hooks/useComposerSuggestions";

import type { QueryTextContext } from "@/entities/query/command/text";

interface UseComposerAutocompleteOptions {
  focused: boolean;
  wordDraft: string;
  leftTokens: ComposerLeftTokens;
  leftKey: string;
  suggestContext: QueryTextContext;
  selectorOnly?: boolean;
}

const EMPTY_SUGGESTIONS: ChunkSuggestion[] = [];

/** Keeps suggestions referentially stable during typing by keying on `leftKey`. */
export const useComposerAutocomplete = ({
  focused,
  wordDraft,
  leftTokens,
  leftKey,
  suggestContext,
  selectorOnly = false,
}: UseComposerAutocompleteOptions): ChunkSuggestion[] => {
  return useMemo(
    () =>
      focused
        ? suggestNextChunks(wordDraft, leftTokens, suggestContext, 8, { selectorOnly })
        : EMPTY_SUGGESTIONS,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- leftKey identifies leftTokens
    [focused, wordDraft, leftKey, suggestContext, selectorOnly]
  );
};
