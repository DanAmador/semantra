import type { KeyboardEvent } from "react";

import { isActionRow } from "./actionRows";
import { isLocalAnswerRow } from "./localAnswer";
import { entityPinOf, isOneEnterRow, isPendingEntityRow } from "./oneEnterLookup";
import { isPrefillRow, TEMPLATE_INSERT_TEXT } from "./paletteTemplates";
import { isSceneNodeRow } from "./sceneNodeRows";
import { isVaultNoteRow } from "./startRows";
import { isTourRow } from "./tourRow";
import { isWebRow } from "./webSearch";

import { actsUnpicked, type CommandCandidate } from "@/entities/query/command/text";
import type { CaretTripleSlot } from "@/entities/query/command/text/tripleSlots";
import { isSimilarRow } from "@/features/host-vault/similarNotesPalette";
import { isAskRow } from "@/features/query-planner/askRow";
import type { useComposerState } from "@/features/scene/query-explorer/composer/useComposerState";

export interface PaletteKeyDownDeps {
  composerState: ReturnType<typeof useComposerState>;
  /**
   * The one row the palette is pointing at. Passed in as a VALUE — the same object
   * `PaletteFooter` renders — rather than re-derived here from `(suggestions, selectedIndex)`,
   * so there is no second lookup that could answer differently from the one the user is
   * reading. That is the whole of PG6's invariant: the footer describes the row Enter runs.
   */
  activeSuggestion: CommandCandidate | undefined;
  /**
   * The palette's own runnability predicate (`isRunnableSuggestion`), the SAME one that
   * decides which rows selection may land on. Enter must ask it before dispatching:
   * `handleSuggestionRun` routes the four special id prefixes through `routeSpecialCandidate`
   * before any runnability check of its own, and selection can legitimately sit on a
   * non-runnable row (`resolvePaletteSelectionIndex` falls back to index 0 when nothing in
   * the list is runnable).
   */
  isRunnable: (candidate: CommandCandidate) => boolean;
  /**
   * Whether the user moved to `activeSuggestion` themselves (`resolvePaletteSelection`'s
   * `picked`). A row the parser only guessed at runs on Enter only when picked (N1 round 3).
   */
  activePicked: boolean;
  tripleSlot: CaretTripleSlot | null;
  inline: boolean;
  handleSuggestionRun: (candidate: CommandCandidate) => void;
  /**
   * Pins an entity row into the phrase as a `Label (Id)` pill (the palette's
   * `disambiguateEntity`). Tab's job on a one-Enter entity row (#60), whose Enter now runs
   * the entity with its neighbors: pinning stays one key away for anyone composing more.
   */
  pinEntity: (candidate: CommandCandidate) => void;
  applySharedTemplateBranch: (candidate: CommandCandidate) => boolean;
  setQuery: (value: string) => void;
  /** `useQueryAuthoring`'s arrow/Enter runner, the default leaf. */
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}

/** The palette's `QueryInput` keydown handler; layers pill-aware Backspace, triple Enter/Tab routing, and inline Escape on top of `useQueryAuthoring`'s generic `onKeyDown`. */
export const handlePaletteKeyDown = (
  event: KeyboardEvent<HTMLTextAreaElement>,
  deps: PaletteKeyDownDeps
): void => {
  const {
    composerState,
    activeSuggestion,
    isRunnable,
    activePicked,
    tripleSlot,
    inline,
    handleSuggestionRun,
    pinEntity,
    applySharedTemplateBranch,
    setQuery,
    onKeyDown,
  } = deps;

  // A pill is one thing, so it deletes as one thing; without this, Backspace eats an entity id a character at a time, re-resolving to nonsense along the way.
  if (event.key === "Backspace" && composerState.wordDraft === "") {
    if (composerState.deletePillBefore()) event.preventDefault();
    return;
  }
  // Enter runs the row the footer is describing, whatever kind of row that is. This used to
  // intercept `triple-` rows only (their picks carry no commands, so `useQueryAuthoring`'s
  // `run()` silently no-ops on them) and leave everything else to the generic handler's own
  // `candidates[selectedIndex]` lookup. One dispatch for every row means the footer's promise
  // and the keyboard's behavior are the same decision, not two that happen to agree;
  // `handleSuggestionRun` is also exactly what a click on the row does.
  //
  // Gated on the palette's own `isRunnable`, which unifying the dispatch dropped:
  // `handleSuggestionRun` routes the four special id prefixes through
  // `routeSpecialCandidate` before checking anything, so without the gate Enter on a row
  // the palette refuses to run (a disabled note row, an entity row carrying no commands)
  // still fired a side effect.
  //
  // `preventDefault` unconditionally when a row is selected, INCLUDING when the gate
  // declines: cmdk's root element handles Enter itself (`case "Enter"` in cmdk 1.1.1's
  // root `onKeyDown`, which fires the selected item's `onSelect` — our `handleSuggestionRun`
  // again — and is skipped only when `event.defaultPrevented`). Declining without
  // preventing default would therefore not decline at all; it would hand the row to a
  // second, ungated dispatch.
  //
  // N1 (round 3): a row resolved from a guess ("Dim Sum" read as `dim Samuel Beckett`) runs only
  // once the user has picked it. Unpicked, Enter is consumed and does nothing.
  if (event.key === "Enter" && activeSuggestion) {
    event.preventDefault();
    // Enter never writes over what was typed: a starter or an example is Tab's (or a click's) to put in.
    if (isPrefillRow(activeSuggestion) && composerState.value.trim()) return;
    if (isRunnable(activeSuggestion) && (activePicked || actsUnpicked(activeSuggestion))) {
      handleSuggestionRun(activeSuggestion);
    }
    return;
  }
  if (event.key === "Tab") {
    const active = activeSuggestion; // same row the footer's "Tab Autocomplete" hint is about
    if (active) {
      event.preventDefault();
      if (applySharedTemplateBranch(active)) {
        // consumed (descriptor / path / select-neighbors)
      } else if (isWebRow(active) || isAskRow(active) || isActionRow(active) || isSimilarRow(active) || isSceneNodeRow(active) || isVaultNoteRow(active) || isLocalAnswerRow(active) || isTourRow(active)) {
        // Nothing to complete: its label says what it does, it is not something to type.
      } else if (isPendingEntityRow(active)) {
        // #60 review I1: the row answers an older term; pinning it would insert the previous
        // term's entity. Consumed and inert until the newer search lands.
      } else if (entityPinOf(active)) {
        // #60: any entity row with a pinnable lookup, in every state (review M5: `find hum` and
        // `path Ada to hum` used to fall through to `setQuery(label)` and lose the verb). Before
        // the triple branch below, which hands entity rows to `handleSuggestionRun`, and that
        // RUNS a one-Enter row: a self-pilled bare word (`volcano`) opens a subject slot, so a
        // one-Enter row can meet a non-null `tripleSlot`.
        pinEntity(active);
      } else if (isOneEnterRow(active)) {
        // #60 review I3: runnable here but not pinnable (another source's row, or an id the
        // `Label (Id)` notation cannot carry). Tab does nothing rather than corrupt the input,
        // and the footer does not advertise it (`isTabMeaningful`).
      } else if (active.id.startsWith("template-")) {
        // A template row outside `TEMPLATE_INSERT_TEXT` (the no-match teaching rows) falls
        // back to its own `program.sourceText`, the same fallback `selectTemplate`
        // (CommandPalette.tsx) uses.
        setQuery(TEMPLATE_INSERT_TEXT[active.id] || active.program.sourceText);
      } else if (
        // A triple pick must splice into the existing phrase via `handleSuggestionRun`, not the generic `setQuery` fallback, which would blow away everything typed.
        tripleSlot &&
        (active.id.startsWith("triple-") ||
          active.id.startsWith("wikidata-search:"))
      ) {
        handleSuggestionRun(active);
      } else {
        setQuery(active.label);
      }
    }
    return;
  }
  if (event.key === "Escape" && inline) {
    event.preventDefault();
    setQuery("");
    composerState.textareaRef.current?.blur();
    return;
  }
  onKeyDown(event);
};
