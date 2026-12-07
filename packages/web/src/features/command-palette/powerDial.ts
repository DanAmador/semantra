/** Power/streamline presentation dial: a single `power: boolean` gates two post-ranking reorderings over an already-ranked list, without ever re-ranking or reparsing. */
import { boostEmptySceneSuggestions } from "./orderSuggestions";

import type { CommandCandidate } from "@/entities/query/command/text";

/** Power OFF: demote the empty-scene "Advanced" divider as before. Power ON: skip the demotion, leaving candidates untouched. */
export const applyPowerGatedEmptySceneBoost = (
  candidates: CommandCandidate[],
  sceneIsEmpty: boolean,
  power: boolean
): CommandCandidate[] =>
  power ? candidates : boostEmptySceneSuggestions(candidates, sceneIsEmpty);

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
