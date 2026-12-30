import type { CommandCandidate } from "@/entities/query/command/text";
import type { SourceResolution } from "@/entities/query/command/text/sourceResolution";

/**
 * The palette's `Ask` row: hand the text to the query planner. A question gets it first, and Enter asks
 * (`orderQuestion` in `paletteOrder.ts`). Any other text gets it last, where it acts on a bare Enter
 * only when no other row could run; beside rows that could, it is `fuzzy` (it must be picked, N1), so
 * a stray Enter never asks a model. ⌘↵ asks from any row.
 */

export const ASK_ROW_ID = "ask:plan";

export const isAskRow = (candidate: { id: string }): boolean => candidate.id === ASK_ROW_ID;

/** Text worth asking about: two words or more. */
export const wantsAsk = (text: string): boolean => {
  const trimmed = text.trim();
  return trimmed.length >= 6 && trimmed.split(/\s+/).length >= 2 && !/^@[\w-]+$/.test(trimmed);
};

export const askRowCandidate = (query: string, resolution: SourceResolution = "explicit"): CommandCandidate => ({
  id: ASK_ROW_ID,
  label: `Ask "${query.trim()}"`,
  group: "Traversal",
  confidence: 1,
  program: { sourceText: query, statements: [] },
  commands: [],
  diagnostics: [],
  chips: [],
  disabled: false,
  resolution,
});

const couldRun = (candidate: CommandCandidate): boolean => !candidate.disabled && candidate.commands.length > 0;

export const withAskRow = (suggestions: CommandCandidate[], query: string, enabled: boolean): CommandCandidate[] =>
  enabled && wantsAsk(query)
    ? [...suggestions, askRowCandidate(query, suggestions.some(couldRun) ? "fuzzy" : "explicit")]
    : suggestions;
