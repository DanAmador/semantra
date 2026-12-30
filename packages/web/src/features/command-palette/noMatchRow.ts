import type { CommandCandidate } from "@/entities/query/command/text";

export const NO_MATCH_ROW_ID = "no-match-note";

/** The one line under a text nothing answers. It only says so: it is never run. */
export const noMatchRow = (text: string): CommandCandidate => {
  const typed = text.trim();
  return {
    id: NO_MATCH_ROW_ID,
    label: `No matches for "${typed.length > 42 ? `${typed.slice(0, 42)}…` : typed}"`,
    group: "Structural",
    confidence: 0,
    program: { sourceText: "", statements: [] },
    commands: [],
    diagnostics: [],
    chips: [],
    disabled: true,
  };
};
