import type { CommandCandidate } from "@/entities/query/command/text";

/**
 * The palette's way to "Similar notes", with no runtime imports: the palette is on the browser app's
 * eager path, so what it imports from host-vault must bring nothing Obsidian-specific
 * (`similarNotes.ts` registers itself here while the plugin's app is mounted).
 */
export interface SimilarNotesPalette {
  /** The rows a typed text gets; `only` when the text asks for this and nothing else reads it. */
  rows(query: string): { rows: CommandCandidate[]; only: boolean };
  /** Runs one of those rows. */
  run(rowId: string): void;
}

export const SIMILAR_ROW_PREFIX = "similar-notes:";

export const isSimilarRow = (candidate: { id: string }): boolean => candidate.id.startsWith(SIMILAR_ROW_PREFIX);

let palette: SimilarNotesPalette | null = null;

export const setSimilarNotesPalette = (next: SimilarNotesPalette): (() => void) => {
  palette = next;
  return () => {
    if (palette === next) palette = null;
  };
};

export const similarNotesPalette = (): SimilarNotesPalette | null => palette;
