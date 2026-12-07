import type { CommandCandidate } from "@/entities/query/command/text";

/**
 * The tour's invitation, as the palette's first row while the Scene is empty and the field is
 * bare (ticket semantra/quiet-scene/133). It replaces the "New here?" button the empty Scene's
 * card used to carry. The row carries no command: the palette starts the tour itself.
 */
export const TOUR_ROW_ID = "tour:start";

export const isTourRow = (candidate: { id: string }): boolean => candidate.id === TOUR_ROW_ID;

const tourRowCandidate = (): CommandCandidate => ({
  id: TOUR_ROW_ID,
  label: "Take the tour",
  group: "Structural",
  confidence: 1,
  program: { sourceText: "", statements: [] },
  commands: [],
  diagnostics: [],
  chips: [],
  disabled: false,
  // Like the Ask row beside rows that could run: it must be picked (↑↓ or a click), so a bare Enter
  // in the empty field keeps arming `find`, and never starts a tour by accident.
  resolution: "fuzzy",
});

/** `suggestions` with the tour first when `show` (an empty Scene, a bare field, a tour on offer). */
export const withTourRow = (suggestions: CommandCandidate[], show: boolean): CommandCandidate[] =>
  show ? [tourRowCandidate(), ...suggestions] : suggestions;
