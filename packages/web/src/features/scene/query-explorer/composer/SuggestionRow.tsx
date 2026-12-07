import type { ChunkSuggestion } from "./composerTokens";

import { cn } from "@/shared/lib/utils";

interface SuggestionRowProps {
  suggestion: ChunkSuggestion;
  active: boolean;
  /** Fuzzy fallback row (doesn't fit at the caret) — rendered muted. */
  dimmed?: boolean;
  onPick: () => void;
  onHover: () => void;
}

export const SuggestionRow = ({
  suggestion,
  active,
  dimmed = false,
  onPick,
  onHover,
}: SuggestionRowProps) => (
  <button
    type="button"
    onMouseDown={(event) => {
      event.preventDefault();
      onPick();
    }}
    onMouseEnter={onHover}
    aria-selected={active}
    className={cn(
      "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition",
      active
        ? "bg-violet-500/15 text-violet-100"
        : dimmed
          ? "text-slate-500 hover:bg-slate-800/40"
          : "text-slate-300 hover:bg-slate-800/60"
    )}
  >
    <span className="min-w-0 flex-1 truncate font-medium">
      {suggestion.label}
    </span>
    {suggestion.hint && (
      <span className="hidden truncate text-[10px] text-slate-500 sm:block">
        {suggestion.hint}
      </span>
    )}
    <span className="shrink-0 rounded-sm bg-slate-800/80 px-1 text-[9px] uppercase tracking-wide text-slate-500">
      {suggestion.detail}
    </span>
  </button>
);
