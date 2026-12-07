import { useState } from "react";

import { deriveEntitySearchTerm, MIN_SEARCH_CHARS } from "./entitySearchTerm";
import { entityTermAtCaret } from "./entityTermAtCaret";
import { type useConnectorBindings } from "./useConnectorBindings";

import { type CommandCandidate } from "@/entities/query/command/text";
import { type tripleSlotAtCaret } from "@/entities/query/command/text/tripleSlots";
import { useDebouncedAbortable } from "@/shared/hooks/useDebouncedAbortable";


type ConnectorBindings = ReturnType<typeof useConnectorBindings>;

interface UseEntitySearchArgs {
  entitySearch: ConnectorBindings["entitySearch"];
  entitySearchHost: ConnectorBindings["entitySearchHost"];
  query: string;
  caret: number;
  tripleSlot: ReturnType<typeof tripleSlotAtCaret> | null;
  propertyPhrases: ConnectorBindings["propertyPhrases"];
}

/** Debounced connector entity-search cluster: derives the search term from the caret, runs the abortable fetch, and surfaces results / an inline error flag. */
export const useEntitySearch = ({
  entitySearch,
  entitySearchHost,
  query,
  caret,
  tripleSlot,
  propertyPhrases,
}: UseEntitySearchArgs) => {
  const [entitySuggestions, setEntitySuggestions] = useState<CommandCandidate[]>([]);
  // Surfaced instead of a silently-empty candidate list when the connector's
  // live entity search throws (throttle/outage), a one-line error row, no toast.
  const [entitySearchError, setEntitySearchError] = useState(false);
  // True from the moment a search is SCHEDULED (the debounce, via `onStart`) until it
  // settles. Without it, `entitySuggestions === []` means two different things — "came
  // back empty" and "hasn't come back yet" — and every consumer downstream reads the
  // second as the first: the palette announced "no matches" and swapped in teaching rows
  // the user could press Enter on while their own search was still in flight.
  const [entitySearchPending, setEntitySearchPending] = useState(false);
  // #60 review I1: the term the CURRENT rows answer. Rows outlive a term change for the
  // debounce plus the round trip, and one Enter now runs the top row, so the palette must be
  // able to tell "results for what you typed" from "results for what you typed before".
  const [entitySuggestionsTerm, setEntitySuggestionsTerm] = useState<string | null>(null);

  // `entityTermAtCaret` is the single source of truth for this span; `deriveEntitySearchTerm` is kept only as the fallback before the caret has entered the body.
  const caretTerm = entityTermAtCaret(query, caret, { propertyPhrases });
  // Inside a triple ATTEMPT, the search term is the slot draft, not `entityTermAtCaret`'s coarser span. The predicate slot needs no entity search (suggestions come from `propertyPhrases` alone), so it sends "" and the fetch is skipped.
  const entitySearchTerm = (
    tripleSlot
      ? tripleSlot.slot === "predicate"
        ? ""
        : tripleSlot.draft
      : (caretTerm?.text ?? deriveEntitySearchTerm(query))
  ).trim();

  useDebouncedAbortable(
    Boolean(entitySearch) && entitySearchTerm.length >= MIN_SEARCH_CHARS,
    async (signal) => {
      if (!entitySearch) {
        // Unreachable (`enabled` already requires it); belt-and-braces so an early
        // return can never strand `entitySearchPending` at true forever.
        setEntitySearchPending(false);
        return;
      }
      try {
        const results = await entitySearch({
          query: entitySearchTerm,
          signal,
          ...(entitySearchHost ? { source: entitySearchHost } : {}),
        });
        if (!signal.aborted) {
          setEntitySuggestions(results);
          setEntitySuggestionsTerm(entitySearchTerm);
          setEntitySearchError(false);
          setEntitySearchPending(false);
        }
      } catch {
        // Aborts are expected churn as the user types; only a real failure of an
        // in-flight search should surface the inline error row.
        if (!signal.aborted) {
          setEntitySuggestions([]);
          setEntitySearchError(true);
          setEntitySearchPending(false);
        }
      }
      // An ABORTED search deliberately leaves `entitySearchPending` alone: the abort came
      // from the cleanup of an effect whose replacement has already called `onStart`
      // again (or `onDisabled`), so clearing it here would blink the flag off mid-churn.
    },
    () => {
      setEntitySuggestions([]);
      setEntitySuggestionsTerm(null);
      setEntitySearchError(false);
      setEntitySearchPending(false);
    },
    [entitySearch, entitySearchTerm],
    // The flag has to go up when the search is SCHEDULED, not when it is sent, or the
    // debounce window itself still reads as "came back empty". `onStart` is the hook's
    // own documented seam for exactly this.
    //
    // The error flag has to come DOWN in the same breath. It describes the search that
    // just failed, not the one being scheduled, and while both are true at once the
    // teaching fallback is suppressed (on pending) AND the empty-state line is suppressed
    // (on error), so the list is blank under a stale red banner for the debounce plus the
    // round trip — on every keystroke, for as long as an outage lasts. If the retry fails
    // too, the `catch` puts the banner straight back.
    {
      onStart: () => {
        setEntitySearchError(false);
        setEntitySearchPending(true);
      },
    },
  );

  // `entitySearchTerm` is deliberately NOT returned: it is a caret-derived internal (it is
  // `""` in the predicate slot, for one), and the palette's last remaining read of it was
  // the empty-state line that mistook it for "how much has the user typed" — the PG8 bug.
  // Only the comparison leaves the hook, not the term itself (see the note above).
  const entitySuggestionsFresh = entitySuggestionsTerm === entitySearchTerm;
  return { entitySuggestions, entitySearchError, entitySearchPending, entitySuggestionsFresh };
};
