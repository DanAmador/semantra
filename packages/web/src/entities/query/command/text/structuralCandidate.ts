import type { QueryCommand } from "@/entities/query/command/queryCommand";
import type {
  CommandCandidate,
  CommandChip,
  QueryTextDiagnostic,
} from "@/entities/query/command/text/queryTextTypes";

/**
 * Builds a Structural-group {@link CommandCandidate}. Shared by the parser and every
 * connector contributing via `suggestCommands`, so connector-owned verbs render
 * identically to parser-owned ones. `disabled` surfaces a diagnostic with no runnable commands.
 */
export const structuralCandidate = ({
  sourceText,
  variantId,
  id,
  label,
  hint,
  commands,
  chips,
  diagnostics = [],
  disabled = false,
  confidence = 0.85,
}: {
  sourceText: string;
  variantId: string;
  /**
   * Override the candidate id. Defaults to `text:${variantId}:${sourceText}`. A
   * connector whose id is load-bearing downstream (e.g. Wikidata's prefix-matched
   * ids) pins it verbatim here.
   */
  id?: string;
  label: string;
  hint: string;
  commands: QueryCommand[];
  chips: CommandChip[];
  diagnostics?: QueryTextDiagnostic[];
  disabled?: boolean;
  confidence?: number;
}): CommandCandidate => ({
  id: id ?? `text:${variantId}:${sourceText}`,
  label,
  hint,
  group: "Structural",
  confidence: disabled ? Math.min(confidence, 0.25) : confidence,
  program: {
    sourceText,
    statements: [
      {
        sourceText,
        sourceLabel: label,
        effectors: [],
        diagnostics,
        commands: disabled ? [] : commands,
        chips,
        disabled,
      },
    ],
  },
  commands: disabled ? [] : commands,
  diagnostics,
  chips,
  disabled,
});
