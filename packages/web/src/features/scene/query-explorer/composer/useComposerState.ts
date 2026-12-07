import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type ChangeEvent,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

import type { RenderNode, Segment } from "./composerSegments";
import type { ChunkSuggestion, SlotState } from "./composerTokens";
import { useComposerLivePreview } from "./hooks/useComposerLivePreview";
import { useComposerParseState } from "./hooks/useComposerParseState";
import { useComposerSuggestions } from "./hooks/useComposerSuggestions";
import type { ComposerLeftTokens } from "./hooks/useComposerSuggestions";
import { useComposerTextState } from "./hooks/useComposerTextState";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type {
  CommandCandidate,
  CommandNamedQuery,
  QueryTextContext,
  QueryTextDiagnostic,
} from "@/entities/query/command/text";

export interface UseComposerStateOptions {
  onRun: (commands: QueryCommand[]) => void;
  namedQueries?: CommandNamedQuery[];
  initialValue?: string;
  clearOnRun?: boolean;
  onValueChange?: (value: string) => void;
  autoRunKey?: string | number;
  selectorOnly?: boolean;
  livePreview?: boolean;
  /** Connector id -> resolved label; renders a resolved id as a named pill. */
  entityLabels?: ReadonlyMap<string, string>;
  /** Opt-in triple property vocabulary threaded to `segment()`; omit outside the palette. */
  propertyPhrases?: readonly string[];
}

/**
 * The composer's full state surface, as returned by `useComposerState`.
 * Named + exported so downstream consumers (e.g. `QueryInput`) can `Pick<>`
 * exactly the fields they read instead of erasing this to `any`.
 */
export interface ComposerState {
  value: string;
  caret: number;
  focused: boolean;
  setFocused: Dispatch<SetStateAction<boolean>>;
  activeIndex: number;
  setActiveIndex: Dispatch<SetStateAction<number>>;
  textareaRef: RefObject<HTMLTextAreaElement>;
  segments: Segment[];
  committedSegments: Segment[];
  renderTree: RenderNode[];
  hasSetAlgebra: boolean;
  wordStart: number;
  wordDraft: string;
  leftTokens: ComposerLeftTokens;
  leftKey: string;
  slots: SlotState;
  hint: string;
  candidates: CommandCandidate[];
  best: CommandCandidate | undefined;
  runnable: boolean;
  warning: QueryTextDiagnostic | undefined;
  suggestContext: QueryTextContext;
  applyChange: (nextValue: string, nextCaret: number) => void;
  onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
  syncCaret: () => void;
  commitSuggestion: (suggestion: ChunkSuggestion) => void;
  deletePillBefore: () => boolean;
  run: () => void;
  previewId: string;
  suppressPanelAfterRun: boolean;
}

export const useComposerState = ({
  onRun,
  namedQueries,
  initialValue,
  clearOnRun = true,
  onValueChange,
  autoRunKey,
  selectorOnly = false,
  livePreview = false,
  entityLabels,
  propertyPhrases,
}: UseComposerStateOptions): ComposerState => {
  const {
    value,
    caret,
    focused,
    setFocused,
    textareaRef,
    applyChange: applyChangeRaw,
    onChange: onChangeRaw,
    syncCaret,
  } = useComposerTextState({ initialValue, onValueChange });

  // The suggestion panel's visibility derives from `focused && suggestions.length
  // > 0` with no open/closed flag; this suppresses it from run() until the next edit.
  const [suppressPanelAfterRun, setSuppressPanelAfterRun] = useState(false);

  const applyChange = useCallback(
    (nextValue: string, nextCaret: number) => {
      setSuppressPanelAfterRun(false);
      applyChangeRaw(nextValue, nextCaret);
    },
    [applyChangeRaw]
  );

  const onChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setSuppressPanelAfterRun(false);
      onChangeRaw(event);
    },
    [onChangeRaw]
  );

  const {
    suggestContext,
    segments,
    committedSegments,
    renderTree,
    hasSetAlgebra,
    candidates,
    best,
    warning,
  } = useComposerParseState({
    value,
    focused,
    caret,
    selectorOnly,
    namedQueries,
    entityLabels,
    propertyPhrases,
  });

  const {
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
  } = useComposerSuggestions({
    value,
    caret,
    segments,
    committedSegments,
    applyChange,
    selectorOnly,
  });

  const runnable = Boolean(
    best &&
      !best.disabled &&
      best.commands.length > 0 &&
      (selectorOnly || slots.hasAction)
  );

  const run = useCallback(() => {
    if (!runnable || !best) return;
    onRun(best.commands);
    // Suppression only applies when the field clears on run; when `clearOnRun`
    // is false (an inline operand editor that stays mounted after "save"),
    // leave the panel alone. Uses the raw setter so it doesn't flip the flag back off.
    if (clearOnRun) {
      applyChangeRaw("", 0);
      setSuppressPanelAfterRun(true);
    }
  }, [runnable, best, onRun, clearOnRun, applyChangeRaw]);

  const didMountAutoRun = useRef(false);
  const autoRunLatest = useRef({ runnable, best, value, onRun });
  useEffect(() => {
    autoRunLatest.current = { runnable, best, value, onRun };
  }, [runnable, best, value, onRun]);

  useEffect(() => {
    if (autoRunKey === undefined) return;
    if (!didMountAutoRun.current) {
      didMountAutoRun.current = true;
      return;
    }
    const latest = autoRunLatest.current;
    if (latest.runnable && latest.best && latest.value.trim() !== "") {
      latest.onRun(latest.best.commands);
    }
  }, [autoRunKey]);

  const previewId = useComposerLivePreview({
    livePreview,
    focused,
    value,
    best,
  });

  return {
    value,
    caret,
    focused,
    setFocused,
    activeIndex,
    setActiveIndex,
    textareaRef,
    segments,
    // Exposed so the palette can hand the caret-free pill view to
    // `tripleSlotAtCaret` for slot detection before a phrase is fully typed.
    committedSegments,
    renderTree,
    hasSetAlgebra,
    wordStart,
    wordDraft,
    leftTokens,
    leftKey,
    slots,
    hint,
    candidates,
    best,
    runnable,
    warning,
    suggestContext,
    applyChange,
    onChange,
    syncCaret,
    commitSuggestion,
    deletePillBefore,
    run,
    previewId,
    suppressPanelAfterRun,
  };
};
