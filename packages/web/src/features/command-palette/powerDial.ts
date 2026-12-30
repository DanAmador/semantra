/** Power/streamline presentation dial: a single `power: boolean` gates one post-ranking reordering over an already-ranked list, without ever re-ranking or reparsing; the grammar starter rows are gated by it too (`assembleSuggestions.ts`). */
import type { CommandCandidate } from "@/entities/query/command/text";

// A `@handle` completion row resolves to source kind `byQueryResult`, produced only by `resolveRef` when parsing `@handle` references.
const isHandleCandidate = (candidate: CommandCandidate): boolean =>
  candidate.program.statements.some(
    (statement) => statement.source?.kind === "byQueryResult"
  );

/** Power ON: stable-partition `@handle` rows ahead of non-handle rows, preserving relative order within each group. Power OFF is identity. */
export const applyHandleFirstTiebreak = (
  candidates: CommandCandidate[],
  power: boolean
): CommandCandidate[] => {
  if (!power) return candidates;
  const handles: CommandCandidate[] = [];
  const rest: CommandCandidate[] = [];
  for (const candidate of candidates) {
    (isHandleCandidate(candidate) ? handles : rest).push(candidate);
  }
  return [...handles, ...rest];
};
