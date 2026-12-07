import { kindAliases } from "./commandIndex";
import type {
  CommandCandidate,
  CommandChip,
  QueryTextContext,
} from "./queryTextTypes";

import type { QueryCommand } from "@/entities/query/command/queryCommand";

const HIDE_VERBS = ["hide ", "filter out ", "remove "];
const SHOW_VERBS = ["show ", "unhide ", "reveal "];

/** Strip a leading hide/show verb so the remainder is the kind term to match. */
const stripVisibilityVerb = (
  text: string
): { term: string; force: "hide" | "show" | null } => {
  const lower = text.toLowerCase();
  for (const verb of HIDE_VERBS) {
    if (lower.startsWith(verb)) return { term: text.slice(verb.length).trim(), force: "hide" };
  }
  for (const verb of SHOW_VERBS) {
    if (lower.startsWith(verb)) return { term: text.slice(verb.length).trim(), force: "show" };
  }
  return { term: text.trim(), force: null };
};

/**
 * Kind-visibility "Hide/Show kind: X" system candidates, folded in so `parseCommandText`
 * is the single candidate source both chromes consume. Emitted only when
 * `context.isKindHidden` is provided; an explicit verb forces direction, else it toggles.
 */
export const kindVisibilityCandidates = (
  sourceText: string,
  context: QueryTextContext
): CommandCandidate[] => {
  const isKindHidden = context.isKindHidden;
  if (!isKindHidden) return [];
  const { term, force } = stripVisibilityVerb(sourceText);
  if (term.length < 2) return [];
  const termLower = term.toLowerCase();

  const matches: Array<{ kind: string; exact: boolean; wantShow: boolean }> = [];
  for (const kind of context.knownKinds) {
    const kindLower = kind.toLowerCase();
    const exact = kindLower === termLower || kindAliases(kind).includes(termLower.replace(/\s+/g, " "));
    if (!exact && !kindLower.includes(termLower)) continue;
    const hidden = isKindHidden(kind);
    const wantShow = force === "show" || (force === null && hidden);
    matches.push({ kind, exact, wantShow });
  }
  // Exact matches first, mirroring the legacy ranking.
  matches.sort((a, b) => Number(b.exact) - Number(a.exact));

  return matches.map(({ kind, exact, wantShow }) => {
    const command: QueryCommand = wantShow
      ? { family: "traversal", kind: "showKind", nodeKind: kind }
      : { family: "traversal", kind: "hideKind", nodeKind: kind };
    const label = `${wantShow ? "Show" : "Hide"} kind: ${kind}`;
    const chips: CommandChip[] = [
      { kind: "action", label: wantShow ? "show" : "hide" },
      { kind: "selector", label: kind },
    ];
    return {
      id: `${wantShow ? "show" : "hide"}-kind:${kind}`,
      label,
      hint: wantShow ? "reveal nodes of this kind" : "hide nodes of this kind",
      group: "Traversal" as const,
      // High confidence so kind toggles surface near the top, as they did in the old palette.
      confidence: exact ? 0.99 : 0.92,
      program: {
        sourceText,
        statements: [
          {
            sourceText,
            sourceLabel: label,
            effectors: [],
            diagnostics: [],
            commands: [command],
            chips,
            disabled: false,
          },
        ],
      },
      commands: [command],
      diagnostics: [],
      chips,
      disabled: false,
      // N1 (round 3): only a typed verb plus the whole kind name toggles unpicked. A partial
      // ("Us" in "musical group", "Man" in "human") or a bare kind word with no verb is still
      // offered, but runs only when the user picks it.
      resolution: exact && force !== null ? "exact" : "fuzzy",
    };
  });
};
