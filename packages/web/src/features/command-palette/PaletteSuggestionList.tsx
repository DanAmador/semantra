import { Loader2 } from "lucide-react";

import { MIN_SEARCH_CHARS } from "./entitySearchTerm";
import { isAdvancedGrammarSuggestion } from "./orderSuggestions";
import { REMOTE_PROPOSAL_ID } from "./paletteCandidates";
import { paletteRowGroups } from "./paletteRowGroups";
import { RECENT_HEADING } from "./recentNodes";
import { RemoteQueryProposalCard } from "./RemoteQueryProposalCard";
import { SuggestionItem } from "./SuggestionItem";
import type { RemoteProposalState } from "./useRemoteQueryProposal";

import { type CommandCandidate } from "@/entities/query/command/text";
import { onPointerMoved } from "@/shared/lib/dom";
import {
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
  TooltipProvider,
} from "@/shared/ui";

export interface PaletteEmptyMessageInput {
  /** Length of the TRIMMED text the user actually typed. The too-short hint keys on this and nothing else. */
  trimmedQueryLength: number;
  /** A connector entity search is scheduled or in flight (`useEntitySearch`). */
  entitySearchPending: boolean;
}

/**
 * The one line shown when the list is empty, or `null` when the honest answer is to say
 * nothing at all.
 *
 * PG8: the too-short hint used to be the `else` of `canSearchEntities && entitySearchTerm.length >= 3`,
 * so it fired for two unrelated reasons and told users who had typed sixteen characters to
 * type three. It now keys strictly on what the user typed.
 *
 * Fix round: this also carried a `No matches for '<term>'` branch, which the same change
 * made unreachable — past the floor in the `idle` status (the only status that renders an
 * empty state at all) `assembleSuggestions`'s fallback always returns rows, so the list is
 * never empty there. It is deleted rather than kept as defence in depth: an unreachable
 * empty-state line is a second place for the palette's "no matches" wording to drift from
 * the one the user actually sees, which is `noMatchFallback`'s note row. The one genuinely
 * empty past-the-floor window is a search still in flight, and it gets its own line.
 */
export const paletteEmptyMessage = ({
  trimmedQueryLength,
  entitySearchPending,
}: PaletteEmptyMessageInput): string | null => {
  if (trimmedQueryLength < MIN_SEARCH_CHARS) {
    return `Type at least ${MIN_SEARCH_CHARS} characters to search.`;
  }
  // The teaching rows are held back until the search settles (see `assembleSuggestions`),
  // so this window really is empty. Say what is happening rather than pre-judging it as
  // "no matches" — the reason the rows are held back is that nobody knows yet.
  if (entitySearchPending) return "Searching…";
  return null;
};

export interface PaletteSuggestionListProps {
  remoteProposal: RemoteProposalState;
  scopeLabel: string;
  /** The source the entity search runs against; named over its results (#80). */
  entitySourceName?: string;
  entitySearchError: boolean;
  /** A connector entity search is scheduled or in flight; the empty state says so instead
   * of announcing a result nobody has yet. */
  entitySearchPending: boolean;
  /** `phase.kind === "review"`: the review phase shows no suggestion list. */
  inReview: boolean;
  suggestions: CommandCandidate[];
  suggestionIndexById: ReadonlyMap<string, number>;
  selectedIndex: number;
  /**
   * Moves the highlight to a hovered row without picking it (N2, round 4): a guessed row the
   * pointer rests on neither previews nor runs on a bare Enter until an arrow key or a click
   * picks it.
   */
  followIndex: (index: number) => void;
  onRun: (candidate: CommandCandidate) => void;
  /** Passed to the ready-proposal card's `onRun` (closes the palette). */
  onProposalRun: (() => void) | undefined;
  power: boolean;
  /** Length of the trimmed query; `0` is the empty-query case the empty-scene split keys on, and the too-short hint reads the same number. */
  trimmedQueryLength: number;
  sceneIsEmpty: boolean;
}

/**
 * The palette's results list (banners, empty state, suggestion rows, primary/Advanced split on an empty scene); prop-closed, rendering purely from the parent's enumerable inputs. The first row special-cases `RemoteQueryProposalCard`; cmdk still owns its selection and Enter.
 */
export const PaletteSuggestionList = ({
  remoteProposal,
  scopeLabel,
  entitySourceName,
  entitySearchError,
  entitySearchPending,
  inReview,
  suggestions,
  suggestionIndexById,
  selectedIndex,
  followIndex,
  onRun,
  onProposalRun,
  power,
  trimmedQueryLength,
  sceneIsEmpty,
}: PaletteSuggestionListProps) => {
  const emptyMessage = paletteEmptyMessage({ trimmedQueryLength, entitySearchPending });
  const renderItem = (s: CommandCandidate) => {
    const index = suggestionIndexById.get(s.id) ?? 0;
    // The proposal row shows its resolved terms rather than a label + 3 sliced
    // chips, the ids ARE the content. It is still a plain CommandItem, so
    // selection/Enter/hover are cmdk's, identical to every row below it.
    if (s.id === REMOTE_PROPOSAL_ID && remoteProposal.status === "ready") {
      return (
        <CommandItem
          key={s.id}
          value={s.id}
          aria-selected={index === selectedIndex}
          onSelect={() => onRun(s)}
          onMouseMove={onPointerMoved(() => followIndex(index))}
          disabled={s.disabled}
          className="p-0 data-[disabled=true]:opacity-100"
        >
          <RemoteQueryProposalCard proposal={remoteProposal.proposal} onRun={onProposalRun} />
        </CommandItem>
      );
    }
    return (
      <SuggestionItem
        key={s.id}
        suggestion={s}
        selected={index === selectedIndex}
        onHover={() => followIndex(index)}
        onRun={onRun}
      />
    );
  };

  return (
    <CommandList
      // A list that scrolls takes Tab (#187): focused, the arrows move through it and Enter runs
      // the highlighted row, as after a click on it. The ring is inset: the list's box is clipped.
      tabIndex={0}
      role="listbox"
      aria-label="Command results"
      // max-h-[358px] leaves room below for the StructuralRunPreview + footer;
      // if their combined height changes, update this value too.
      className="max-h-[358px] overflow-y-auto pr-1 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {/* A ready proposal is the list's first row (cmdk owns selection/Enter); only the no-row states (resolving/error) need a live region here. */}
      {remoteProposal.status === "resolving" ? (
        <div className="mx-1 mb-1 flex items-center gap-2 px-3 py-2.5 text-sm text-slate-400">
          <Loader2 size={13} className="animate-spin" />
          Resolving terms against {scopeLabel || "the attached sources"}…
        </div>
      ) : remoteProposal.status === "error" ? (
        <div className="mx-1 mb-1 px-3 py-2.5 text-sm text-red-400">{remoteProposal.message}</div>
      ) : null}
      <TooltipProvider>
        {entitySearchError && (
          <div className="px-3 py-2 text-xs text-red-400">
            {/* No em dash: standing owner ruling on user-visible copy. */}
            Couldn&apos;t reach entity search. Check connection.
          </div>
        )}
        {/* Idle-status guard: a find/path phrase always resolves to a plan or reports unresolved terms on the card, never "no matches"; entity-search empty state is a separate question. */}
        {!inReview &&
          remoteProposal.status === "idle" &&
          suggestions.length === 0 &&
          !entitySearchError &&
          emptyMessage !== null && <CommandEmpty>{emptyMessage}</CommandEmpty>}
        {!inReview &&
          suggestions.length > 0 &&
          (() => {
            // Empty scene: split plain verbs from grammar tokens under an "Advanced" divider; power mode skips the split since it already foregrounds grammar rows.
            if (!power && trimmedQueryLength === 0 && sceneIsEmpty) {
              const primary = suggestions.filter((s) => !isAdvancedGrammarSuggestion(s));
              const advanced = suggestions.filter(isAdvancedGrammarSuggestion);
              return (
                <>
                  <CommandGroup>{primary.map(renderItem)}</CommandGroup>
                  {advanced.length > 0 && (
                    <CommandGroup heading="Advanced">{advanced.map(renderItem)}</CommandGroup>
                  )}
                </>
              );
            }
            // PG6: a committed entity's default action leads, and the property rows below
            // it get a heading saying they are a different offer. Everything else comes
            // back as one unlabelled group, exactly as before.
            return paletteRowGroups(suggestions, entitySourceName, trimmedQueryLength === 0 ? RECENT_HEADING : undefined).map((group) => (
              <CommandGroup key={group.key} heading={group.heading}>
                {group.rows.map(renderItem)}
              </CommandGroup>
            ));
          })()}
      </TooltipProvider>
    </CommandList>
  );
};
