import { Fragment } from "react";

import { SECTION_META } from "./composerTokens";
import { QueryInput } from "./QueryInput";
import { SuggestionRow } from "./SuggestionRow";
import { useComposerAutocomplete } from "./useComposerAutocomplete";
import { useComposerState } from "./useComposerState";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type { CommandNamedQuery } from "@/entities/query/command/text";
import { cn } from "@/shared/lib/utils";


// Chips style only background + inset ring (box-shadow) + border radius, never
// padding/margin/border-width/font-weight, or the highlight layer drifts out of
// alignment with the textarea beneath.

export interface QueryComposerProps {
  onRun: (commands: QueryCommand[]) => void;
  /**
   * NamedQuery handles this composer can reference via `@handle`. Merged into
   * the parse context so the top-query (and operand) editors resolve refs.
   */
  namedQueries?: CommandNamedQuery[];
  /** Seed text (e.g. an operand editor re-opening its definition). */
  initialValue?: string;
  /** Overlay placeholder shown while the field is empty. */
  placeholder?: string;
  /** Run-button label (default `run`). */
  runLabel?: string;
  /** Clear the field after a successful run (default `true`). */
  clearOnRun?: boolean;
  /** Notified on every value change (lets a parent mirror the live draft). */
  onChange?: (value: string) => void;
  /**
   * Re-run the current runnable command when this key changes. Used for parent
   * controls that change query parameters outside the text field.
   */
  autoRunKey?: string | number;
  /**
   * Selector-first mode: authors only the set (sources + traversal + set-ops),
   * never an appearance action; a neutral `select` is injected only for lowering.
   */
  selectorOnly?: boolean;
  /** While focused, debounced-highlight the selector's resolved node set in the
   *  scene so you see what it matches before committing; cleared on blur. */
  livePreview?: boolean;
}

export const QueryComposer = ({
  onRun,
  namedQueries,
  initialValue,
  placeholder,
  runLabel = "run",
  clearOnRun = true,
  onChange: onValueChange,
  autoRunKey,
  selectorOnly = false,
  livePreview = false,
}: QueryComposerProps) => {
  const state = useComposerState({
    onRun,
    namedQueries,
    initialValue,
    clearOnRun,
    onValueChange,
    autoRunKey,
    selectorOnly,
    livePreview,
  });

  const suggestions = useComposerAutocomplete({
    focused: state.focused,
    wordDraft: state.wordDraft,
    leftTokens: state.leftTokens,
    leftKey: state.leftKey,
    suggestContext: state.suggestContext,
    selectorOnly,
  });

  const safeActive = state.activeIndex < suggestions.length ? state.activeIndex : -1;

  // Inline ghost completion: the top *valid* suggestion whose inserted text
  // extends what's typed, offered only when the caret is at the end (so the
  // ghost lines up after the draft in the overlay). Tab / → accepts it.
  const ghostMatch = (() => {
    if (!state.wordDraft || state.caret !== state.value.length) return undefined;
    const lower = state.wordDraft.toLowerCase();
    return suggestions.find(
      (s) =>
        s.section !== "fuzzy" &&
        s.token.text.length > state.wordDraft.length &&
        s.token.text.toLowerCase().startsWith(lower)
    );
  })();
  const ghost = ghostMatch ? ghostMatch.token.text.slice(state.wordDraft.length) : "";

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      state.run();
      return;
    }
    if (event.key === "ArrowDown" && suggestions.length > 0) {
      event.preventDefault();
      state.setActiveIndex((i) => (i + 1) % suggestions.length);
      return;
    }
    if (event.key === "ArrowUp" && suggestions.length > 0) {
      event.preventDefault();
      state.setActiveIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
      return;
    }
    // → accepts the inline ghost completion when the caret is at the very end.
    if (event.key === "ArrowRight" && ghostMatch && state.caret === state.value.length) {
      event.preventDefault();
      state.commitSuggestion(ghostMatch);
      return;
    }
    if (event.key === "Tab" && suggestions.length > 0 && state.wordDraft.trim()) {
      event.preventDefault();
      // Prefer the ghost (top valid prefix match), else the highlighted row.
      state.commitSuggestion(
        ghostMatch ?? suggestions[safeActive >= 0 ? safeActive : 0]!
      );
      return;
    }
    if (event.key === "Enter") {
      // Enter commits the active suggestion if one is highlighted, otherwise
      // it submits the query for mouse/keyboard parity.
      event.preventDefault();
      if (safeActive >= 0 && suggestions[safeActive]) {
        state.commitSuggestion(suggestions[safeActive]!);
      } else if (state.runnable) {
        state.run();
      }
      return;
    }
    if (event.key === "Backspace" && state.wordDraft === "") {
      if (state.deletePillBefore()) event.preventDefault();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      state.applyChange("", 0);
    }
  };



  const showPanel =
    state.focused && suggestions.length > 0 && !state.suppressPanelAfterRun;

  return (
    <div className="flex flex-col gap-1.5 w-full">
      <QueryInput
        state={state}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        runLabel={runLabel}
        selectorOnly={selectorOnly}
        ghost={ghost}
      />

      {showPanel && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2">
          <div className="flex items-center justify-between px-1 pb-1 text-[9px] uppercase tracking-wide text-slate-600">
            <span>
              Next: <span className="text-slate-400">{state.hint}</span>
            </span>
            <span>↑↓ · Tab picks · Enter runs</span>
          </div>
          <div className="space-y-0.5">
            {suggestions.map((suggestion, index) => {
              const prev = suggestions[index - 1];
              const section = suggestion.section;
              const showHeader = section && prev?.section !== section;
              const fuzzy = section === "fuzzy";
              return (
                <Fragment key={suggestion.id}>
                  {showHeader && (
                    <div
                      className={cn(
                        "flex items-center gap-2 px-2 pb-0.5 pt-1 text-[9px] uppercase tracking-wide",
                        fuzzy ? "text-slate-600" : "text-violet-300/70"
                      )}
                    >
                      {fuzzy && <span className="h-px flex-1 bg-white/5" />}
                      <span>{SECTION_META[section].label}</span>
                      <span className="h-px flex-1 bg-white/5" />
                    </div>
                  )}
                  <SuggestionRow
                    suggestion={suggestion}
                    active={index === safeActive}
                    dimmed={fuzzy}
                    onPick={() => state.commitSuggestion(suggestion)}
                    onHover={() => state.setActiveIndex(index)}
                  />
                </Fragment>
              );
            })}
          </div>
          {state.slots.structuralKind === "query" && (
            <div className="px-1 pt-1 text-[10px] text-slate-500">
              Type your question, then press Enter to add it.
            </div>
          )}
        </div>
      )}

      {state.warning && state.value.trim() !== "" && (
        <div className="flex items-center gap-1 border-t border-white/5 px-2.5 py-1 text-[10px] text-amber-300">
          <span className="truncate">{state.warning.message}</span>
        </div>
      )}
    </div>
  );
};
