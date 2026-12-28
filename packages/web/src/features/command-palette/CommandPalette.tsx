import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { assembleSuggestions } from "./assembleSuggestions";
import { CollapsibleSuggestions } from "./CollapsibleSuggestions";
import { type PathSeed, useCommandPaletteStore } from "./commandPaletteStore";
import { DescriptorModeForm } from "./DescriptorModeForm";
import { deriveEntitySearchTerm } from "./entitySearchTerm";
import {
  computeHasCommittedPillBeforeCaret,
  entityTermAtCaret,
  tripleAttemptState,
} from "./entityTermAtCaret";
import { handlePaletteKeyDown } from "./handlePaletteKeyDown";
import { NeighborComposer } from "./NeighborComposer";
import {
  entityEnterRuns as computeEntityEnterRuns,
  entityPinOf,
  isOneEnterRow,
  isPendingEntityRow,
} from "./oneEnterLookup";
import {
  parsePathTerms,
  proposalEntityDescriptions,
  proposalEntityLabels,
} from "./paletteCandidates";
import { isTabMeaningful, PaletteFooter } from "./PaletteFooter";
import {
  adoptedSelectionIndex,
  followedSelectionAnchor,
  paletteSelectionAnchor,
  resolvePaletteSelection,
  type PaletteSelectionAnchor,
} from "./paletteSelection";
import { PaletteSuggestionList } from "./PaletteSuggestionList";
import {
  DESCRIPTOR_MODE_PREFIX,
  TEMPLATE_INSERT_TEXT,
} from "./paletteTemplates";
import { PathComposer } from "./PathComposer";
import { QuickStartSuggestions } from "./QuickStartSuggestions";
import { useRecentNodesStore } from "./recentNodes";
import { isSceneNodeRow, isSceneNodeShown, sceneNodeIdOf, selectAndFocusNode } from "./sceneNodeRows";
import { withSimilarRows } from "./similarRows";
import { isTourRow, withTourRow } from "./tourRow";
import { useConnectorBindings } from "./useConnectorBindings";
import { useEntitySearch } from "./useEntitySearch";
import { usePalettePreview } from "./usePalettePreview";
import { useQueryContext } from "./useQueryContext";
import { useRemoteQueryProposal } from "./useRemoteQueryProposal";
import { isWebRow, onePerLookup, useTypingSourceId, useWebSearch } from "./webSearch";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { actsUnpicked, type CommandCandidate } from "@/entities/query/command/text";
import { printEntityRef } from "@/entities/query/command/text/entityRef";
import { hostFor } from "@/entities/query/command/text/parseRemoteQuery";
import { plainDiagnostic } from "@/entities/query/command/text/plainWords";
import { isCommandShaped } from "@/entities/query/command/text/structuralVerbs";
import { isSimilarRow, similarNotesPalette } from "@/features/host-vault/similarNotesPalette";
import { useQueryAuthoring } from "@/features/query-authoring/useQueryAuthoring";
import { isAskRow, withAskRow } from "@/features/query-planner/askRow";
import { PlanCard } from "@/features/query-planner/PlanCard";
import { usePlannerStore, type PlannerOwner } from "@/features/query-planner/plannerStore";
import { getComposerDescriptor } from "@/features/scene/query-explorer/composer/composerRegistry";
import { QueryInput } from "@/features/scene/query-explorer/composer/QueryInput";
import { useComposerState } from "@/features/scene/query-explorer/composer/useComposerState";
import { startDemoTour, useTourOffered } from "@/features/tour/TourInvitation";
import { isStaticMode } from "@/shared/config/staticMode";
import { useSettledValue } from "@/shared/hooks/useSettledValue";
import { appScopeRoots } from "@/shared/host/appScope";
import { getHost } from "@/shared/host/currentHost";
import { cancelAnimationFrame, clearTimeout, requestAnimationFrame, setTimeout } from "@/shared/lib/timers";
import { cn } from "@/shared/lib/utils";
import { useSessionQueryActivityStore } from "@/shared/store/sessionQueryActivityStore";
import { useViewportControlsStore } from "@/shared/store/viewportControlsStore";
import {
  Command,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/shared/ui";

/** How long typing must pause before a command's "can't run" line appears (review M2). */
const DIAGNOSTIC_SETTLE_MS = 600;

/**
 * Delay in milliseconds before autocomplete suggestions and secondary derivations
 * are computed after typing. Prevents main-thread locks and keystroke lag while writing.
 */
export const AUTOCOMPLETE_SETTLE_MS = 150;

/** Merge newly learned id→text pairs, returning `previous` itself when nothing changed (memo-safe). */
const mergeLearned = (
  previous: ReadonlyMap<string, string>,
  learned: ReadonlyMap<string, string>
): ReadonlyMap<string, string> => {
  let changed = false;
  const merged = new Map(previous);
  for (const [id, text] of learned) {
    if (merged.get(id) !== text) {
      merged.set(id, text);
      changed = true;
    }
  }
  return changed ? merged : previous;
};

export interface CommandPaletteContentProps {
  sourceId: string;
  query: string;
  setQuery: (query: string) => void;
  onClose?: () => void;
  autoFocus?: boolean;
  inline?: boolean;
  /** The Dialog's Close X sits over the composer row's right end; leave it room (ticket 082). */
  reserveCloseSpace?: boolean;
  className?: string;
  onActiveChange?: (active: boolean) => void;
  /** The empty input's hint. */
  placeholder?: string;
  /** Custom debounce delay in ms for computing autocomplete suggestions while typing (defaults to 150ms). */
  autocompleteSettleMs?: number;
}

const DEFAULT_PLACEHOLDER = "Search entities or type a command…";

export const CommandPaletteContent = ({
  sourceId,
  query,
  setQuery,
  onClose,
  autoFocus = false,
  inline = false,
  reserveCloseSpace = false,
  className,
  onActiveChange,
  placeholder = DEFAULT_PLACEHOLDER,
  autocompleteSettleMs,
}: CommandPaletteContentProps) => {
  const { queryContext, scopeLabel, commandNamedQueries, localEntities, sceneIsEmpty } =
    useQueryContext();
  // PG1: the quick-start rail is a first-timer surface. `sceneIsEmpty` alone never
  // fires in the bootstrapped demo (seeds + paths ship attached), so a second,
  // session-scoped trigger (has THIS session run a query yet) keeps the rail visible
  // for a fresh session even in a non-empty scene; either trigger is enough (OR, not
  // a replacement).
  const hasRunQueryThisSession = useSessionQueryActivityStore((s) => s.hasRunQuery);
  // The source a pinned `Label (Id)` ref re-resolves against: the same host the parser picks
  // for a lookup. A primitive, so it is a stable memo dependency below.
  const lookupHostSourceId = useMemo(
    () => hostFor(queryContext, "lookup")?.sourceId,
    [queryContext]
  );
  const showQuickStart = sceneIsEmpty || !hasRunQueryThisSession;

  // Ids this session has seen resolved. Accumulates rather than resetting per-proposal so pills don't flicker back to a raw id mid-resolve.
  const [entityLabels, setEntityLabels] = useState<ReadonlyMap<string, string>>(new Map());
  // #76: and the descriptions those ids resolved with, the predicate slot's kind hint for a
  // pinned entity that isn't on screen yet. Accumulates the same way, for the same reason.
  const [entityDescriptions, setEntityDescriptions] = useState<ReadonlyMap<string, string>>(
    new Map()
  );

  // Resolved first so `propertyPhrases` is available to `useComposerState` below.
  const {
    activeSource,
    connectorId,
    propertyPhrases,
    propertyVocabulary,
    entitySearch,
    canSearchEntities,
    entityResolve,
    entitySearchHost,
  } = useConnectorBindings(useTypingSourceId(sourceId));

  const composerState = useComposerState({
    initialValue: query,
    onValueChange: setQuery,
    entityLabels,
    propertyPhrases,
    onRun: () => {},
    namedQueries: commandNamedQueries,
  });

  useEffect(() => {
    if (!autoFocus) return;
    // A fresh load mounts the card inside a docked panel that stays `visibility:hidden` until the dock's
    // own animation frame reveals it, and focus() on a hidden element does nothing (ticket 087). So after
    // the first attempt, retry on the next ~60 animation frames (about 1 s), the same clock the reveal
    // runs on, and only while nothing else has taken focus, so a field the person picked is never stolen.
    let framesLeft = 60;
    let after: Element | null | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;
    const attempt = () => {
      const textarea = composerState.textareaRef.current;
      if (!textarea || document.activeElement === textarea) return;
      if (after !== undefined && document.activeElement !== after) return;
      textarea.focus();
      if (document.activeElement === textarea) return;
      after = document.activeElement;
      if (framesLeft-- > 0) frame = requestAnimationFrame(attempt);
    };
    timer = setTimeout(attempt, 50);
    return () => {
      clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [autoFocus, composerState.textareaRef]);

  // Autocomplete suggestions and secondary derivations are debounced while typing so
  // rapid keystrokes in the textarea never drop frames or stutter.
  const settleDelay = autocompleteSettleMs ?? AUTOCOMPLETE_SETTLE_MS;
  const [autocompleteQuery, setAutocompleteQuery] = useState(query);
  const autocompleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    // Settle immediately when empty or when debounce is disabled (0ms), so initial/cleared states are instant.
    if (query === "" || settleDelay === 0) {
      if (autocompleteTimerRef.current !== null) {
        clearTimeout(autocompleteTimerRef.current);
        autocompleteTimerRef.current = null;
      }
      setAutocompleteQuery(query);
      return;
    }

    if (autocompleteTimerRef.current !== null) {
      clearTimeout(autocompleteTimerRef.current);
    }

    autocompleteTimerRef.current = setTimeout(() => {
      setAutocompleteQuery(query);
      autocompleteTimerRef.current = null;
    }, settleDelay);

    return () => {
      if (autocompleteTimerRef.current !== null) {
        clearTimeout(autocompleteTimerRef.current);
      }
    };
  }, [query, settleDelay]);

  const flushAutocomplete = useCallback((override?: string) => {
    if (autocompleteTimerRef.current !== null) {
      clearTimeout(autocompleteTimerRef.current);
      autocompleteTimerRef.current = null;
    }
    setAutocompleteQuery(override ?? query);
  }, [query]);

  // The slot-aware dropdown activates only for a genuine verb-less-triple attempt; `tripleAttemptState`
  // is the single pure derivation of the shared signals (`isVerbLessQuery`, `hasPropertyPhraseText`,
  // `hasCommittedPill`, `tripleSlot`). Note `hasCommittedPill` itself is caret-agnostic; the render-time
  // `?` open-slot gate below narrows it further via `hasCommittedPillBeforeCaret` (PG2), while
  // `disambiguateEntity`'s commit-time branch further down still reads this object's broader
  // `hasCommittedPill` directly — the two intentionally read different signals (see the commit-time
  // branch for why that's safe).
  const {
    isVerbLessQuery,
    hasPropertyPhraseText,
    hasCommittedPill,
    hasCommittedPropertyPill,
    tripleSlot,
  } = tripleAttemptState(
    autocompleteQuery,
    composerState.caret,
    composerState.committedSegments,
    propertyPhrases
  );
  // PG2 (fix round 2): `hasCommittedPill` above is caret-agnostic by design (any
  // recognized pill counts, even the term the user is typing right now, since
  // `committedSegments` is computed caret-free) — right for `tripleSlot`'s own
  // fallback, wrong for the `?` open-slot row's gate. A plain bare search whose
  // term happens to match a known kind/resolved id (e.g. "volcano") must not
  // read as triple intent; only a pill actually followed by further input should.
  const hasCommittedPillBeforeCaret = computeHasCommittedPillBeforeCaret(
    composerState.committedSegments,
    composerState.caret
  );
  // #60: a plain entity search (no verb, no connection phrase yet) runs the picked entity with
  // its neighbors on ONE Enter; multi-term input keeps pinning the entity into the phrase.
  // Decided once here and carried on the rows themselves (see `oneEnterLookup.ts`).
  const entityEnterRuns = computeEntityEnterRuns({
    query: autocompleteQuery,
    isVerbLessQuery,
    hasPropertyPhraseText,
    hasCommittedPillBeforeCaret,
  });

  const { entitySuggestions, entitySearchError, entitySearchPending, entitySuggestionsFresh } =
    useEntitySearch({
      entitySearch,
      entitySearchHost,
      query: autocompleteQuery,
      caret: composerState.caret,
      tripleSlot,
      propertyPhrases,
    });
  // Slot-compose mode: the plain input is swapped for a piecewise slot builder.
  const mode = useCommandPaletteStore((s) => s.mode);
  const setMode = useCommandPaletteStore((s) => s.setMode);
  const descriptorId = useCommandPaletteStore((s) => s.descriptorId);
  const setDescriptorId = useCommandPaletteStore((s) => s.setDescriptorId);
  const pathSeed = useCommandPaletteStore((s) => s.pathSeed);
  const setPathSeed = useCommandPaletteStore((s) => s.setPathSeed);
  const phase = useCommandPaletteStore((s) => s.phase);
  // `review` deliberately unused: free-typed `find`/`path` shows its proposal live and Enter runs it directly.
  // Power/streamline dial: a presentation gate applied after ranking (see `powerDial.ts`), never a second suggestion pipeline.
  const power = useViewportControlsStore((s) => s.power);
  const setPower = useViewportControlsStore((s) => s.setPower);
  const remoteProposal = useRemoteQueryProposal(autocompleteQuery, queryContext, propertyPhrases);
  // The query planner (spec 2026-10-11): the Ask row, the Ask button and ⌘↵ hand the text to it,
  // and its card takes the list's place until the plan runs or the person goes back. Never while
  // typing, and not in the static demo, which has no server to plan on.
  const plannerOwner: PlannerOwner = inline ? "inline" : "dialog";
  const plannerState = usePlannerStore((s) => s.state);
  const askPlanner = usePlannerStore((s) => s.ask);
  const runPlan = usePlannerStore((s) => s.run);
  const cancelPlan = usePlannerStore((s) => s.cancel);
  const planHere = plannerState.phase !== "idle" && plannerState.owner === plannerOwner ? plannerState : null;
  // Asking reads the whole text, so a half-typed triple or path in it does not matter; only a
  // composer that replaces the input (path, neighbors, a descriptor form) turns it off.
  const askEnabled = !isStaticMode && mode === null && descriptorId === null;
  const ask = useCallback(
    (text: string) => {
      if (askEnabled && text.trim()) void askPlanner(text, { ...queryContext, activeSourceId: sourceId }, plannerOwner);
    },
    [askEnabled, askPlanner, queryContext, sourceId, plannerOwner]
  );
  const runPlanAndClose = useCallback(async () => {
    // The card stays after the plan runs: the short answer lands in it. Its Done button leaves.
    await runPlan(sourceId);
  }, [runPlan, sourceId]);
  // A plan answers the text it was asked for: editing the text drops it.
  useEffect(() => {
    const current = usePlannerStore.getState().state;
    if (current.phase !== "idle" && current.owner === plannerOwner && current.prompt !== query.trim()) {
      cancelPlan();
    }
  }, [query, plannerOwner, cancelPlan]);
  useEffect(
    () => () => {
      const current = usePlannerStore.getState().state;
      if (current.phase !== "idle" && current.owner === plannerOwner) usePlannerStore.getState().cancel();
    },
    [plannerOwner]
  );

  /** Learn ids→labels, preserving identity when nothing new arrived (memo-safe). */
  const learnEntityLabels = useCallback((learned: ReadonlyMap<string, string>) => {
    if (learned.size === 0) return;
    setEntityLabels((previous) => mergeLearned(previous, learned));
  }, []);

  /** Learn ids→descriptions, same identity rule (#76). */
  const learnEntityDescriptions = useCallback((learned: ReadonlyMap<string, string>) => {
    if (learned.size === 0) return;
    setEntityDescriptions((previous) => mergeLearned(previous, learned));
  }, []);

  // Every resolve teaches the pills; the proposal already did the lookup, so this can never disagree with what will run.
  useEffect(() => {
    if (remoteProposal.status !== "ready") return;
    learnEntityLabels(proposalEntityLabels(remoteProposal.proposal));
    learnEntityDescriptions(proposalEntityDescriptions(remoteProposal.proposal));
  }, [remoteProposal, learnEntityLabels, learnEntityDescriptions]);

  const recentIds = useRecentNodesStore((s) => s.ids);
  const trimmedQueryLength = autocompleteQuery.trim().length;
  const emptyQuery = trimmedQueryLength === 0;

  const assembledSuggestions = useMemo(
    () =>
      assembleSuggestions({
        query: autocompleteQuery,
        queryContext,
        canSearchEntities,
        entitySuggestions,
        entitySearchError,
        entitySearchPending,
        sceneIsEmpty,
        power,
        remoteProposal,
        tripleSlot,
        propertyPhrases,
        propertyVocabulary,
        hasCommittedPropertyPill,
        hasPropertyPhraseText,
        hasCommittedPillBeforeCaret,
        entityLabels,
        entityEnterRuns,
        entitySuggestionsFresh,
        lookupHostSourceId,
        entityDescriptions,
        isNodeActive: isSceneNodeShown,
        recentIds,
      }),
    [
      autocompleteQuery,
      queryContext,
      canSearchEntities,
      entitySuggestions,
      entitySearchError,
      entitySearchPending,
      sceneIsEmpty,
      power,
      remoteProposal,
      tripleSlot,
      propertyPhrases,
      propertyVocabulary,
      hasCommittedPropertyPill,
      hasPropertyPhraseText,
      hasCommittedPillBeforeCaret,
      entityLabels,
      entityEnterRuns,
      entitySuggestionsFresh,
      lookupHostSourceId,
      entityDescriptions,
      recentIds,
    ]
  );
  // The tour leads the bare field while the Scene is empty (ticket semantra/quiet-scene/133).
  const tourOffered = useTourOffered();
  const showTourRow = tourOffered && sceneIsEmpty && emptyQuery;
  const webSearch = useWebSearch({
    term: deriveEntitySearchTerm(autocompleteQuery),
    offered: entityEnterRuns,
  });
  const suggestions = useMemo(
    () =>
      withSimilarRows(autocompleteQuery, [
        ...withTourRow(withAskRow(onePerLookup(assembledSuggestions), autocompleteQuery, askEnabled), showTourRow),
        ...webSearch.rows,
      ]),
    [assembledSuggestions, autocompleteQuery, askEnabled, showTourRow, webSearch.rows]
  );


  const suggestionCommands = (suggestion: CommandCandidate): QueryCommand[] =>
    suggestion.commands;
  const isRunnableSuggestion = (suggestion: CommandCandidate) =>
    suggestion.id.startsWith("template-") ||
    isSceneNodeRow(suggestion) ||
    // `triple-property-*`/`triple-open-*` are prefill/commit picks (commands: []), marked runnable so arrow-key nav doesn't skip them.
    suggestion.id.startsWith("triple-") ||
    isAskRow(suggestion) ||
    isTourRow(suggestion) ||
    isWebRow(suggestion) ||
    (isSimilarRow(suggestion) && !suggestion.disabled) ||
    (!suggestion.disabled && suggestionCommands(suggestion).length > 0);

  const suggestionIndexById = useMemo(
    () =>
      new Map(suggestions.map((suggestion, index) => [suggestion.id, index])),
    [suggestions]
  );

  // PG6: selection is keyed to a row ID, never to a position. The proposal row is PREPENDED
  // the instant it resolves, so an index-keyed selection slid one row down under the user's
  // hands: they arrowed to a property row, the proposal landed, and Enter committed the row
  // above the one they had picked. `anchor` records the row they moved to, the text they
  // moved on, and whether the move was a pick; with no anchor, selection is the first
  // runnable row, which is the entity's default action once it exists. Derived on every
  // render rather than stored, so no stale index can outlive the list it indexed.
  const [anchor, setAnchor] = useState<PaletteSelectionAnchor | null>(null);
  const { index: selectedIndex, picked: selectionPicked } = resolvePaletteSelection({
    suggestions,
    anchor,
    resetKey: query,
    isRunnable: isRunnableSuggestion,
  });
  // N2 (round 4): two ways to move, and only one of them picks. The arrow keys are a
  // deliberate pick. The pointer passing over a row, and cmdk moving its own highlight, only
  // follow: the highlight moves, but a guessed row there neither previews nor runs on a bare
  // Enter. A click runs its row directly through `onSelect`.
  const pickIndex = useCallback(
    (index: number) => {
      setAnchor(paletteSelectionAnchor(suggestions, index, query));
    },
    [suggestions, query]
  );
  const followIndex = useCallback(
    (index: number) => {
      setAnchor((current) =>
        followedSelectionAnchor({
          current,
          suggestions,
          index,
          activeIndex: selectedIndex,
          resetKey: query,
        })
      );
    },
    [suggestions, query, selectedIndex]
  );
  // Resolved ONCE and handed to both the footer and the keydown handler, rather than each
  // looking the row up for itself. This is the structural half of the invariant: the footer
  // cannot describe a row Enter will not run, because there is only one row value.
  const activeSuggestion = suggestions[selectedIndex];

  // #80: the highlighted row previews what it would touch, through `system:preview`, while
  // the input has focus; cleared on blur and when the palette closes.
  // N1 (round 3): a guessed row previews only once the user picks it (see `actsUnpicked`).
  usePalettePreview(activeSuggestion, composerState.focused, selectionPicked);

  // #80: why a command can't run, in the parser's own words, under the input. Only for text
  // the grammar reads as a command: a plain name search is not grammar, and the parser's
  // complaints about it ("No project matched") would only confuse.
  // Review M2: only once typing pauses (an unfinished `[type =` isn't an error yet, and a
  // line that changed on every keystroke was re-announced each time), and in plain words.
  const settledQuery = useSettledValue(query, DIAGNOSTIC_SETTLE_MS);
  const commandDiagnostic =
    settledQuery === query &&
    composerState.warning?.severity === "error" &&
    isCommandShaped(query)
      ? plainDiagnostic(composerState.warning.message)
      : undefined;

  // Template rows carry no commands, so useQueryAuthoring.run() short-circuits them; route selection here instead: compose-mode templates open their builder, the rest prefill the composer stub and keep input focus.
  const enterDescriptorMode = (id: string) => {
    setDescriptorId(id);
    setMode(null);
    setPathSeed(null);
    setQuery("");
  };

  /** Template branches shared by click and Tab-arm: descriptor-mode entry plus the three mode-switch templates. Returns true when it consumed the candidate. */
  const applySharedTemplateBranch = (candidate: CommandCandidate): boolean => {
    if (candidate.id.startsWith(DESCRIPTOR_MODE_PREFIX)) {
      enterDescriptorMode(candidate.id.slice(DESCRIPTOR_MODE_PREFIX.length));
      return true;
    }
    if (candidate.id === "template-path-disambiguate") {
      setPathSeed(parsePathTerms(query));
      setMode("path");
      setQuery("");
      return true;
    }
    if (candidate.id === "template-path") {
      setPathSeed(null);
      setMode("path");
      setQuery("");
      return true;
    }
    if (candidate.id === "template-select-neighbors") {
      setMode("neighbor");
      setQuery("");
      return true;
    }
    return false;
  };

  const selectTemplate = (candidate: CommandCandidate) => {
    if (applySharedTemplateBranch(candidate)) return;
    // `setQuery` alone would not update the composer's own text state (it reads `initialValue` once); `applyChange` writes it directly and propagates via `onValueChange`. Rows outside the static map (e.g. the no-match teaching examples) prefill their own sourceText.
    const insertText = TEMPLATE_INSERT_TEXT[candidate.id] ?? candidate.program.sourceText;
    composerState.applyChange(insertText, insertText.length);
    flushAutocomplete(insertText);
    composerState.textareaRef.current?.focus();
  };

  /** Commits a `property` pill at the predicate draft and advances the caret into the object slot, via the same commit idiom `QueryComposer` uses for every chunk pick. */
  const commitPropertyPhrase = (candidate: CommandCandidate) => {
    composerState.commitSuggestion({
      id: candidate.id,
      label: candidate.label,
      detail: "",
      token: { type: "property", text: candidate.program.sourceText, label: candidate.label },
    });
    composerState.textareaRef.current?.focus();
  };

  /** A `?` open-slot pick (`triple-open-*`), same commit idiom, `open` category. */
  const commitOpenSlot = (candidate: CommandCandidate) => {
    composerState.commitSuggestion({
      id: candidate.id,
      label: "?",
      detail: "",
      token: { type: "open", text: "?", label: "?" },
    });
    composerState.textareaRef.current?.focus();
  };

  const { onKeyDown, run } = useQueryAuthoring({
    candidates: suggestions,
    getCommands: suggestionCommands,
    isRunnable: isRunnableSuggestion,
    // The ID-keyed derivation above owns where selection sits; the hook keeps arrow
    // navigation and run dispatch, and stores no index of its own.
    selection: { index: selectedIndex, setIndex: pickIndex },
    onRun: (commands, candidate) => {
      // Composer-editing rows (template / entity-disambiguate / triple prefill) route to `routeSpecialCandidate` so Enter refines the phrase rather than running a rival query.
      if (routeSpecialCandidate(candidate)) return;

      if (isAskRow(candidate)) {
        ask(query);
        return;
      }

      void Promise.all(
        commands.map((command) =>
          runQueryCommand(command, { sourceId })
        )
      );
      if (onClose) onClose();

    },
  });

  /** Pinning an entity row inserts `Label (Id)` in place of the searched term, so the proposal re-resolves against the pinned id (labels alone are often ambiguous) and Enter runs that. Reached by Enter/click in multi-term input (path, `find X where`, connection phrases) and by Tab anywhere; a plain search's Enter runs the row instead (#60, `oneEnterLookup.ts`). */
  const disambiguateEntity = (candidate: CommandCandidate) => {
    // #60 review I3: the row's own lookup entity, whatever its connector's id scheme. The
    // id-prefix parse below is only the fallback for a row that carries no lookup.
    const pin = entityPinOf(candidate);
    const entityId =
      pin?.id ??
      (candidate.id.startsWith("wikidata-search:")
        ? candidate.id.slice("wikidata-search:".length)
        : "");
    const entityLabel = pin?.label ?? candidate.label;
    // `Label (Id)` when both are known; falls back to whichever single piece is present.
    const inserted =
      pin?.text ??
      (entityId && entityLabel
        ? printEntityRef({ id: entityId, label: entityLabel })
        : entityId || entityLabel);
    if (!inserted) return;
    // Teach the pill now so the chip appears with the text instead of after the re-resolve round-trips.
    if (entityId && entityLabel) {
      learnEntityLabels(new Map([[entityId, entityLabel]]));
    }
    if (pin?.description) {
      learnEntityDescriptions(new Map([[pin.id, pin.description]]));
    }
    // Commit-time replace span for a verb-less entity pick, split by mode. Deliberately reads the
    // broader, caret-agnostic `hasCommittedPill` here, NOT the narrower `hasCommittedPillBeforeCaret`
    // the render-time `?` gate uses above: by commit time the user has already picked a row, so
    // there's no "is this really triple intent yet" ambiguity left to guard against, unlike the
    // render-time list which must decide before any pick has happened. The two signals are known to
    // agree on every traced case (e.g. bare `volcano` lands on the subject slot either way) but are
    // not the same read, and may diverge for inputs not yet exercised. Triple picks always get an
    // unconditional trailing space to promote the ref into a pill.
    if (isVerbLessQuery && (hasPropertyPhraseText || hasCommittedPill)) {
      // Structured triple state: reuse the render-gated `tripleSlot`, non-null here by this branch's guard.
      const slot = tripleSlot;
      if (slot && slot.slot !== "predicate") {
        const [start, end] = slot.span;
        const next = query.slice(0, start) + inserted + " " + query.slice(end);
        const caret = start + inserted.length + 1;
        composerState.applyChange(next, caret);
        flushAutocomplete(next);
        composerState.textareaRef.current?.focus();
        return;
      }
    } else if (isVerbLessQuery) {
      // Bare entity-search state: replace the whole trimmed query (what the search actually matched against), not just the caret's word, which would corrupt multi-word picks. Not gated on the connector having property phrases: without them `entityTermAtCaret` finds no term in verb-less text, and the fallback below would append the ref after the typed name (#60 review I3).
      const start = query.length - query.trimStart().length;
      const end = query.trimEnd().length;
      const next = query.slice(0, start) + inserted + " " + query.slice(end);
      const caret = start + inserted.length + 1;
      composerState.applyChange(next, caret);
      flushAutocomplete(next);
      composerState.textareaRef.current?.focus();
      return;
    }
    // Replace only the caret's term; recomputed here since a row click doesn't move the textarea's native caret.
    const span = entityTermAtCaret(query, composerState.caret, { propertyPhrases });
    const [start, end] = span ? [span.start, span.end] : [query.length, query.length];
    const sep = !span && query.length > 0 && !/\s$/.test(query) ? " " : "";
    const atEnd = end >= query.trimEnd().length; // trailing space only promotes an end-of-line term
    const next = query.slice(0, start) + sep + inserted + (atEnd ? " " : "") + query.slice(end);
    const caret = start + sep.length + inserted.length + (atEnd ? 1 : 0);
    // `applyChange`, not `setQuery`: the composer owns the visible text; setting the store alone would leave the input showing stale text.
    composerState.applyChange(next, caret);
    flushAutocomplete(next);
    composerState.textareaRef.current?.focus();
  };

  /** Shared by the keyboard and mouse/Enter runners: routes composer-editing rows (template, entity-disambiguate, triple prefill/commit) instead of dispatching a command; returns true if it consumed the candidate. */
  const routeSpecialCandidate = (candidate: CommandCandidate): boolean => {
    // The plugin's one call to Wikidata from the palette: the person picked the row that says so.
    if (isWebRow(candidate)) {
      void webSearch.ask();
      composerState.textareaRef.current?.focus();
      return true;
    }
    // #60 review I1: a row that still answers an older term does nothing, rather than run or
    // pin the previous term's hit; the fresh rows replace it when the newer search lands.
    if (isPendingEntityRow(candidate)) return true;
    // #60: a one-Enter entity row is an ordinary runnable row (entity plus neighbors), not a
    // composer edit; checked before the entity-row branch below, which would pin it instead.
    if (isOneEnterRow(candidate)) return false;
    if (isSimilarRow(candidate)) {
      if (!candidate.disabled) {
        similarNotesPalette()?.run(candidate.id);
        if (onClose) onClose();
      }
      return true;
    }
    if (candidate.id.startsWith("template-")) {
      selectTemplate(candidate);
      return true;
    }
    // #80: a node of the Scene is selected and framed, then the palette steps aside.
    if (isSceneNodeRow(candidate)) {
      selectAndFocusNode(sceneNodeIdOf(candidate));
      if (onClose) onClose();
      return true;
    }
    // Any other entity row pins: the Wikidata id scheme, or any connector's row that carries a
    // pinnable lookup (#60 review I3). Without the second half, an imported file's row RAN its
    // depth-0 lookup from inside a `find`/`path` phrase instead of pinning into it.
    if (candidate.id.startsWith("wikidata-search:") || entityPinOf(candidate)) {
      disambiguateEntity(candidate);
      return true;
    }
    if (candidate.id.startsWith("triple-property-")) {
      commitPropertyPhrase(candidate);
      return true;
    }
    if (candidate.id.startsWith("triple-open-")) {
      commitOpenSlot(candidate);
      return true;
    }
    if (isAskRow(candidate)) {
      ask(query);
      return true;
    }
    if (isTourRow(candidate)) {
      startDemoTour();
      if (onClose) onClose();
      return true;
    }
    return false;
  };

  const handleSuggestionRun = (candidate: CommandCandidate) => {
    if (routeSpecialCandidate(candidate)) return;
    run(candidate);
  };

  // A descriptor form dispatches its built command through the same runner the free-text/slot modes use, then closes the palette.
  const commitDescriptorCommand = (command: QueryCommand) => {
    void runQueryCommand(command, { sourceId });
    setDescriptorId(null);
    if (onClose) onClose();
  };

  const activeDescriptor = descriptorId
    ? getComposerDescriptor(descriptorId)
    : undefined;

  const hasTyped = query.trim().length > 0;
  // On the empty Scene's card (`inline`), the suggestion list stays closed until something is
  // typed (ticket semantra/ui-audit/325); the ⌘K pop-up keeps its list always open.
  const suggestionsOpen =
    !inline || hasTyped || mode !== null || descriptorId !== null || planHere !== null;

  const isInputActive =
    hasTyped ||
    mode !== null ||
    descriptorId !== null ||
    composerState.focused;

  // A run in-flight is orthogonal to `isInputActive`: while busy the palette yields to `StructuralRunPreview` alone, pulled outside the input-collapsible block so it can't collapse to `max-h-0`.
  useEffect(() => {
    if (onActiveChange) {
      onActiveChange(isInputActive);
    }
  }, [isInputActive, onActiveChange]);

  // PG6: the footer is the palette's single hint surface. `QueryInput`'s "add an action to
  // run" is driven by `state.slots.hasAction` from the LOCAL DSL composer, which knows
  // nothing about the palette's list — a resolved entity ref carries no action verb, yet
  // Enter brings it into the scene. Whenever a row is selected the footer already says
  // exactly what Enter will do, so a second, dumber hint can only contradict it. This used
  // to key on `remoteProposal.status === "ready"` alone, which left the hint up for the
  // whole resolve window and for every non-remote row.
  //
  // In practice this SUPPRESSES the hint outright rather than leaving a fallback: since
  // `resolvePaletteSelection` returns index 0 (not -1) for any non-empty list,
  // `activeSuggestion` is defined whenever `suggestions.length > 0`, which is nearly
  // always. The surviving window is a genuinely empty list, and the deliberate reading is
  // the one above: the footer is the single hint surface, so the composer's own hint stays
  // out of the way.
  const queryInputState =
    activeSuggestion !== undefined
      ? { ...composerState, slots: { ...composerState.slots, hasAction: true } }
      : composerState;

  // The footer's "Tab Autocomplete" hint must mirror the same branching the Tab `onKeyDown` handler uses, via the shared pure `isTabMeaningful`.
  const tabIsMeaningful = isTabMeaningful(activeSuggestion, tripleSlot !== null);

  const activeId = activeSuggestion?.id || "";
  // cmdk keeps a selection of its own and moves it UNPROMPTED when the selected item
  // unmounts (its `selectFirstItem`), and on its own pointer-move. Every real user gesture
  // reaches us first (arrows via `handlePaletteKeyDown`, hover via the row's `onMouseMove` (`onPointerMoved`),
  // click via `onSelect`), so this callback exists only to stop cmdk's highlight drifting
  // away from ours, and it only ever follows: nothing cmdk announces is a pick (N2, round 4).
  // Which announcements it may act on is decided by the pure `adoptedSelectionIndex` (an echo
  // of the row we already point at, and a row our own resolver would refuse as an anchor, are
  // both ignored — see its docblock).
  // See `paletteRowGroups` for why the group shape stays constant: it is what keeps the
  // unmount, and so this whole path, from firing while the user is looking at the list.
  const handleValueChange = (val: string) => {
    const index = adoptedSelectionIndex({
      suggestions,
      value: val,
      activeId,
      isRunnable: isRunnableSuggestion,
    });
    if (index !== null) followIndex(index);
  };

  const queryInput = (
    <QueryInput
      state={queryInputState}
      onKeyDown={(event) => {
        // ⌘↵ / Ctrl+↵ asks the planner whatever row is selected.
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && askEnabled && query.trim()) {
          event.preventDefault();
          ask(query);
          return;
        }
        // An open plan card owns Enter (run, or try again) and the arrows (the list is hidden).
        if (planHere) {
          if (event.key === "Enter") {
            event.preventDefault();
            if (planHere.phase === "ready") void runPlanAndClose();
            else if (planHere.phase === "error") ask(planHere.prompt);
            return;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            cancelPlan();
            return;
          }
          if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Tab") {
            event.preventDefault();
            return;
          }
        }
        // While the inline suggestion list is closed, keep Enter/Tab/arrows from acting on hidden
        // rows, but let Escape reach `handlePaletteKeyDown` so it still clears and leaves the field.
        if (!suggestionsOpen && event.key !== "Escape") {
          if (event.key === "Enter") event.preventDefault();
          return;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Tab") {
          flushAutocomplete();
        }
        let activeToRun = activeSuggestion;
        if (event.key === "Enter" && query !== autocompleteQuery) {
          const instant = withSimilarRows(query, withAskRow(assembleSuggestions({
            query,
            queryContext,
            canSearchEntities,
            entitySuggestions,
            entitySearchError,
            entitySearchPending,
            sceneIsEmpty,
            power,
            remoteProposal,
            tripleSlot,
            propertyPhrases,
            propertyVocabulary,
            hasCommittedPropertyPill,
            hasPropertyPhraseText,
            hasCommittedPillBeforeCaret,
            entityLabels,
            entityEnterRuns,
            entitySuggestionsFresh,
            lookupHostSourceId,
            entityDescriptions,
          }), query, askEnabled));
          activeToRun =
            instant.find(
              (c) => !c.disabled && (c.commands.length > 0 || isAskRow(c) || isSimilarRow(c)) && actsUnpicked(c)
            ) ?? instant[0];
        }
        handlePaletteKeyDown(event, {
          composerState,
          activeSuggestion: activeToRun,
          isRunnable: isRunnableSuggestion,
          activePicked: selectionPicked,
          tripleSlot,
          inline,
          handleSuggestionRun,
          pinEntity: disambiguateEntity,
          applySharedTemplateBranch,
          setQuery,
          onKeyDown,
        });
      }}
      placeholder={placeholder}
      focusTone={inline ? "signal" : "default"}
      onAsk={askEnabled && (!inline || hasTyped) ? () => ask(query) : undefined}
      isAsking={planHere?.phase === "planning"}
    />
  );

  return (
    <Command
      shouldFilter={false}
      value={activeId}
      onValueChange={handleValueChange}
      className={cn(
        // AR3: the violet-500 rgba glow was a leftover from the pre-ember accent
        // system (dead on both real render paths — CommandPalette.tsx's own
        // `shadow-2xl` and SceneEmptyState's `shadow-none` already override it via
        // `cn`/twMerge). Replaced with design.md's "one soft ambient elevation
        // shadow for floating panels" using the same `shadow-{size} shadow-{color}`
        // vocabulary already used for floating chrome elsewhere (PathModeBanner,
        // RunFeedbackChip, KindLegend, RowProjectionControl); `border-slate-800`
        // stays as-is, already covered by the Tailwind slate remap (design.md).
        "flex h-full w-full flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-950/80 backdrop-blur-md shadow-2xl shadow-black/50",
        className
      )}
    >
      {mode === "path" ? (
        <PathComposer
          sourceId={sourceId}
          sourceName={activeSource?.sourceName}
          connectorId={connectorId}
          localEntities={localEntities}
          connectorSearch={entityResolve}
          sceneRoute={queryContext.sceneRoute}
          seed={pathSeed ?? undefined}
          onExit={() => {
            setMode(null);
            setPathSeed(null);
          }}
          onClose={() => {
            if (onClose) onClose();
          }}
        />
      ) : mode === "neighbor" ? (
        <NeighborComposer
          sourceId={sourceId}
          context={queryContext}
          connectorSearch={entityResolve}
          onExit={() => setMode(null)}
          onClose={() => {
            if (onClose) onClose();
          }}
        />
      ) : activeDescriptor ? (
        <DescriptorModeForm
          sourceId={sourceId}
          descriptor={activeDescriptor}
          onCommit={commitDescriptorCommand}
          onExit={() => setDescriptorId(null)}
          onClose={onClose}
        />
      ) : (
        <>
          <div data-palette-composer className={cn(inline ? "p-0" : "p-3", reserveCloseSpace && "pr-7")}>
            {queryInput}
            {commandDiagnostic && (
              <p
                data-testid="palette-diagnostic"
                aria-live="polite"
                className="px-1 pt-1.5 text-[11px] text-amber-300"
              >
                {commandDiagnostic}
              </p>
            )}
          </div>
          {/* Collapsed (an inline palette before anything is typed), it is out of the accessibility tree (#187, ui-audit/325). */}
          <CollapsibleSuggestions open={suggestionsOpen} className={inline && suggestionsOpen ? "mt-3" : undefined}>
            {planHere ? (
              <PlanCard
                state={planHere}
                onRun={() => void runPlanAndClose()}
                onBack={cancelPlan}
                onRetry={() => ask(planHere.prompt)}
                onAsk={(text) => {
                  setQuery(text);
                  ask(text);
                }}
                onDone={() => {
                  cancelPlan();
                  onClose?.();
                }}
              />
            ) : (
              <>
            {!inline && emptyQuery && showQuickStart ? (
              <QuickStartSuggestions
                sourceId={sourceId}
                onDispatched={onClose}
                // The empty Scene's own card offers the map under its field; the pop-up hides that card.
                withMapOfMath={!inline}
                className="px-3 pt-3"
              />
            ) : null}
            <PaletteSuggestionList
              remoteProposal={remoteProposal}
              scopeLabel={scopeLabel}
              entitySourceName={entitySearchHost?.sourceName}
              entitySearchError={entitySearchError}
              entitySearchPending={entitySearchPending}
              inReview={phase.kind === "review"}
              suggestions={suggestions}
              suggestionIndexById={suggestionIndexById}
              selectedIndex={selectedIndex}
              followIndex={followIndex}
              onRun={handleSuggestionRun}
              onProposalRun={onClose}
              power={power}
              trimmedQueryLength={trimmedQueryLength}
              sceneIsEmpty={sceneIsEmpty}
            />
            <PaletteFooter
              tabIsMeaningful={tabIsMeaningful}
              power={power}
              setPower={setPower}
              activeSuggestion={activeSuggestion}
              activePicked={selectionPicked}
            />
              </>
            )}
          </CollapsibleSuggestions>
        </>
      )}
    </Command>
  );
};

/**
 * Radix's DismissableLayer intercepts Escape on `document` in the CAPTURE phase, before any
 * per-keystroke handler inside a composer even runs, so left alone it always dismisses the
 * whole palette on the first Escape. Merely suppressing that dismiss (via the Dialog's
 * `onEscapeKeyDown`) is not enough on its own: the actual step-back has to come from
 * *somewhere*, and each composer's per-input Escape handlers only exist on its `<input>`
 * elements — focusable non-input children (PathComposer's "↵ Review path" footer button, a
 * `LockedChip` shared by both composers) have no Escape handler of their own, so tabbing to
 * one and pressing Escape used to suppress the dismiss and then do nothing, leaving the
 * palette stuck open. This function performs the step-back itself for *any* composer mode —
 * `"path"` resets `setMode(null)` + `setPathSeed(null)`, `"neighbor"` resets `setMode(null)`
 * only — mirroring that composer's own `onExit` prop above, so the behavior no longer depends
 * on which element has focus. Only `mode === null` (plain text entry, no composer open) is a
 * no-op here and falls through to Radix's default dismiss, closing the palette. A second
 * Escape after the step-back (mode now `null`) takes that same fallthrough.
 * Exported standalone (pure aside from the passed-in setters) so the two-step decision can be
 * pinned directly, without driving the whole tree. (The tree itself mounts fine under vitest
 * since PG10 — see CommandPalette.mount.test.tsx.)
 */
export const handlePaletteEscapeKeyDown = (
  event: Pick<KeyboardEvent, "preventDefault">,
  mode: "path" | "neighbor" | null,
  actions: {
    setMode: (mode: "path" | "neighbor" | null) => void;
    setPathSeed: (seed: PathSeed | null) => void;
  }
): void => {
  if (mode === null) return;
  event.preventDefault();
  actions.setMode(null);
  if (mode === "path") {
    actions.setPathSeed(null);
  }
};

export const CommandPalette = ({ sourceId }: { sourceId: string }) => {
  const { isOpen, query, close, closeAfterRun, setQuery } = useCommandPaletteStore();
  const mode = useCommandPaletteStore((s) => s.mode);
  const setMode = useCommandPaletteStore((s) => s.setMode);
  const setPathSeed = useCommandPaletteStore((s) => s.setPathSeed);
  const onOpenChange = (next: boolean) => {
    if (!next) {
      close();
    }
  };

  const handleEscapeKeyDown = (event: KeyboardEvent) => {
    // An open plan card steps back to the list first, as a composer does.
    const planner = usePlannerStore.getState();
    if (planner.state.phase !== "idle" && planner.state.owner === "dialog") {
      event.preventDefault();
      planner.cancel();
      return;
    }
    handlePaletteEscapeKeyDown(event, mode, { setMode, setPathSeed });
  };

  // Read as the palette renders: where the app's pane is, when it lives inside Obsidian's window.
  const pane = isOpen && getHost().preferredLayout === "thin" ? appScopeRoots()[0]?.getBoundingClientRect() : undefined;

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        onEscapeKeyDown={handleEscapeKeyDown}
        // #80: no backdrop blur. The highlighted row previews its effect in the scene behind
        // the palette, and a blurred scene hid exactly that preview. The veil is the Dialog's own
        // (`bg-foreground`, so it follows the theme; audit D12), only lighter.
        // In Obsidian only the pane is dimmed, and dark in both themes (ticket 322).
        overlayClassName={pane ? "bg-black/30" : "bg-foreground/20"}
        overlayStyle={pane ? { left: pane.left, top: pane.top, width: pane.width, height: pane.height, right: "auto", bottom: "auto" } : undefined}
        // Ticket 082: top-anchored (not centred), so the search box stays where the person is
        // typing while the list grows and shrinks below it; the list scrolls inside its own max height.
        className="top-[12vh] max-w-xl translate-y-0 overflow-hidden border-slate-800 bg-transparent p-0 shadow-none data-[state=closed]:slide-out-to-top-[2%] data-[state=open]:slide-in-from-top-[2%]"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Type a question or a command; results update as you type. Press Enter to run.
        </DialogDescription>
        <CommandPaletteContent
          sourceId={sourceId}
          query={query}
          setQuery={setQuery}
          // The content calls this once a command is dispatched (Esc and the veil go through `close`).
          onClose={closeAfterRun}
          // eslint-disable-next-line jsx-a11y/no-autofocus -- Modal command palette requires input focus on open
          autoFocus={isOpen}
          reserveCloseSpace
          className="border-none shadow-2xl"
        />
      </DialogContent>
    </Dialog>
  );
};
