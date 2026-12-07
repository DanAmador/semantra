
import { MIN_SEARCH_CHARS } from "./entitySearchTerm";
import { prepareEntityRows } from "./oneEnterLookup";
import { hasLeadingCommandVerb, orderSuggestions } from "./orderSuggestions";
import {
  bareRefProposalCandidate,
  parsePathTerms,
  pathDisambiguateCandidate,
  remoteProposalCandidate,
} from "./paletteCandidates";
import {
  DESCRIPTOR_TEMPLATES,
  GRAMMAR_TEMPLATES,
  noMatchFallback,
} from "./paletteTemplates";
import { applyHandleFirstTiebreak, applyPowerGatedEmptySceneBoost } from "./powerDial";
import { committedSubjectKindTerm, predicateAffinityTerms } from "./predicateAffinity";
import { recentRows } from "./recentNodes";
import { sceneNodeRows } from "./sceneNodeRows";
import { tripleSlotSuggestions } from "./tripleSlotSuggestions";
import { type useConnectorBindings } from "./useConnectorBindings";
import { type useQueryContext } from "./useQueryContext";
import { type useRemoteQueryProposal } from "./useRemoteQueryProposal";

import { parseCommandText, type CommandCandidate } from "@/entities/query/command/text";
import { type tripleSlotAtCaret } from "@/entities/query/command/text/tripleSlots";

type ConnectorBindings = ReturnType<typeof useConnectorBindings>;

interface AssembleSuggestionsInput {
  query: string;
  queryContext: ReturnType<typeof useQueryContext>["queryContext"];
  canSearchEntities: boolean;
  entitySuggestions: CommandCandidate[];
  /** The connector's entity search threw. Kept out of the "no matches" claim: a failed
   * search has no result to report (see the fallback gate below). */
  entitySearchError: boolean;
  /** A connector entity search is scheduled or in flight, so `entitySuggestions === []`
   * means "not back yet", not "came back empty". Suppresses the teaching-row substitution
   * for the duration; see the fallback gate below. */
  entitySearchPending: boolean;
  sceneIsEmpty: boolean;
  power: boolean;
  remoteProposal: ReturnType<typeof useRemoteQueryProposal>;
  tripleSlot: ReturnType<typeof tripleSlotAtCaret> | null;
  propertyPhrases: ConnectorBindings["propertyPhrases"];
  propertyVocabulary: ConnectorBindings["propertyVocabulary"];
  hasCommittedPropertyPill: boolean;
  /** PG2: `tripleAttemptState`'s own signal, threaded through (not re-derived) to gate the `?` open-slot row: a plain entity search shows it only once the input already shows triple intent. */
  hasPropertyPhraseText: boolean;
  /** PG2 (fix round 2): `computeHasCommittedPillBeforeCaret`'s narrower signal, NOT `tripleAttemptState.hasCommittedPill` — that one is caret-agnostic (any recognized pill counts, even the bare term being typed right now, since `committedSegments` is computed caret-free) and over-fires for a plain entity search whose text happens to match a known kind or resolved id. This field is true only once a committed pill is actually followed by further input. */
  hasCommittedPillBeforeCaret: boolean;
  /** Ids this session has seen a connector resolve, mapped to the label it resolved to. The
   * synthesised default-action row is gated on it: without a confirmation in here, a
   * `Label (Id)`-shaped phrase is just text (see `bareRefProposalCandidate`). */
  entityLabels: ReadonlyMap<string, string>;
  /** #60: the palette is in the plain entity-search state (`entityEnterRuns`), so each connector
   * entity row is swapped for its one-Enter twin, which runs the entity with its neighbors
   * instead of pinning it into the phrase. Decided by the caller from composer state this
   * function never sees (verb, command shape, property phrase, committed pills). */
  entityEnterRuns: boolean;
  /** #60 review I1: `entitySuggestions` answer the text as it is now. False while a newer
   * search is out, when the rows still answer the previous term: in the plain state those rows
   * are held (`pending`), so a fast Enter runs nothing rather than the old term's top hit. */
  entitySuggestionsFresh: boolean;
  /** The source a pinned `Label (Id)` ref will re-resolve against (the palette's lookup host);
   * a row from any other source is not offered for pinning. */
  lookupHostSourceId: string | undefined;
  /** #76: resolved entity descriptions by connector id, learned like `entityLabels`. The
   * predicate slot reads a pinned subject's kind off it when the scene doesn't know it yet. */
  entityDescriptions: ReadonlyMap<string, string>;
  /** #80: whether the Scene shows a node, so the scene-node rows leave out one it hides. Absent means every node is shown. */
  isNodeActive?: (id: string) => boolean;
  /** Recent node ids, newest first (#151), listed on the empty query. */
  recentIds?: readonly string[];
}

/** The palette's suggestion-assembly pipeline as a pure function of its inputs: empty-query branch -> bare-`path` branch -> triple-slot branch -> parse+rank+tiebreak+path-disambiguate -> lead row (the resolved proposal, or the same row synthesised from a committed `Label (Id)` ref while that resolve is still out). No refs, no state writes, and no reactive-store reads: everything the ranking needs (including the scene's kinds, as `queryContext.knownKinds`) arrives through the parameter list, so `CommandPalette`'s memo dep list is the whole truth about when this has to re-run. */
export const assembleSuggestions = ({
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
  isNodeActive,
  recentIds = [],
}: AssembleSuggestionsInput): CommandCandidate[] => {
  if (query.trim().length === 0) {
    // PG1: goal verbs (find, path) lead, then highlight/traversal templates, then
    // descriptor rows: the order a first-timer sees before the empty-scene
    // Structural/Traversal boost and the power-gated `@handle`-first tiebreak apply.
    // #76: there is no `seed` row any more. It did what `find` does under a second name,
    // and a first-timer read the two as the same verb; typing `seed …` from muscle memory
    // still works (`entitySearchTerm.ts` strips it).
    return [
      ...recentRows(recentIds, queryContext.entities ?? [], isNodeActive ?? (() => true)),
      ...applyHandleFirstTiebreak(
        applyPowerGatedEmptySceneBoost(
          [...GRAMMAR_TEMPLATES, ...DESCRIPTOR_TEMPLATES],
          sceneIsEmpty,
          power
        ),
        power
      ),
    ];
  }
  // Typing the bare `path` verb surfaces the piecewise builder as the top pick
  // (↵/Tab enters compose mode), discoverable without an empty palette.
  if (/^path\s*$/i.test(query)) {
    const pathTemplate = GRAMMAR_TEMPLATES.find((t) => t.id === "template-path");
    return pathTemplate ? [pathTemplate] : [];
  }
  // #60: in the plain search state the connector's entity rows run on Enter (entity plus
  // neighbors), or are held while they still answer an older term; everywhere else they stay
  // pin-into-the-phrase rows. Prepared once, here, so the triple-slot and ranked branches
  // below both see the same rows.
  const entityRows = prepareEntityRows(entitySuggestions, {
    mode: !entityEnterRuns ? "pin" : entitySuggestionsFresh ? "run" : "pending",
    lookupHostSourceId,
  });
  // A verb-less triple ATTEMPT swaps the generic entity-search/grammar list for the slot-aware one, for THIS input only; text with no triple signal falls through to the engine below.
  let listBody: CommandCandidate[];
  if (tripleSlot) {
    // PG7: only the predicate slot ranks by affinity; `tripleSlot.span[0]` is the
    // property pivot's own start there, i.e. exactly where the subject text ends.
    // `queryContext.entities` is the scene's own nodes (id/label/kind), so a subject
    // already on screen contributes its real kind instead of a guess from its spelling.
    const affinityTerms =
      tripleSlot.slot === "predicate"
        ? predicateAffinityTerms(
            committedSubjectKindTerm(
              query,
              tripleSlot.span[0],
              queryContext.entities,
              entityDescriptions
            ),
            // The scene's kinds come from the context already threaded in
            // (`Array.from(nodeTags)`), not from a store read inside this function.
            queryContext.knownKinds
          )
        : undefined;
    listBody = tripleSlotSuggestions({
      slot: tripleSlot.slot,
      draft: tripleSlot.draft,
      entityCandidates: entityRows,
      propertyPhrases: propertyPhrases ?? [],
      propertyVocabulary,
      affinityTerms,
      // PG2: gates the subject/object branch's trailing `?` row so a plain entity
      // search never shows it. `hasCommittedPillBeforeCaret`, not the broader
      // `hasCommittedPill`, so a lone entity/kind pill matching the term the user
      // is CURRENTLY typing (nothing typed after it yet) doesn't count.
      hasTripleIntent: hasPropertyPhraseText || hasCommittedPillBeforeCaret,
    });
    // Defensive backstop (predicate-leak class; root cause fixed 2026-07-24 — `pillsBefore` in tripleSlots.ts is now strictly-before-caret): once a property pill is committed, strip any predicate row that still leaked through.
    if (hasCommittedPropertyPill) {
      listBody = listBody.filter((c) => !c.id.startsWith("triple-property-"));
    }
  } else {
    // Reuses the `queryContext` memo so `parseCommandText` receives the SAME object across keystrokes; commandIndex's WeakMap-keyed Fuse cache is keyed on that identity.
    const base = parseCommandText(query, queryContext);
    const ranked = canSearchEntities
      ? orderSuggestions(query, entityRows, base)
      : base;
    // Power ON raises `@handle` completion rows ahead of the rest, stably, applied before the path-disambiguate prepend so that row keeps its top position.
    const result = applyHandleFirstTiebreak(ranked, power);
    // Free-typed `X to Y` → offer piecewise disambiguation as the top pick,
    // ahead of the connector's silent top-1 path candidate.
    const pathTerms = parsePathTerms(query);
    listBody = pathTerms ? [pathDisambiguateCandidate(pathTerms), ...result] : result;
    // #80: a plain name also finds the nodes the Scene already holds, ahead of the attached
    // source's own search (which may be another source entirely). Not under a command or a path.
    if (!pathTerms && !hasLeadingCommandVerb(query, base)) {
      listBody = [...sceneNodeRows(query, queryContext.entities ?? [], isNodeActive), ...listBody];
    }
  }
  // A non-empty input that produced nothing is a dead end for a new user; answer with
  // runnable teaching examples instead. Only in the idle-proposal state (resolving/error
  // have their own banner, a ready proposal IS the answer) and only past the character
  // floor, so the "type at least N characters" hint keeps its slot.
  //
  // PG8: this used to also require `!tripleSlot`, which suppressed the fallback in exactly
  // the state that needed it most. `volcano formation` in the demo scene self-pills its
  // first word (a known node kind) and drops the second into the PREDICATE slot, where it
  // matches no property phrase — an empty list, and no teaching rows to escape it. An empty
  // slot list IS a dead end, whichever branch emptied it.
  //
  // What dropping that conjunct exposes, exactly (fix round: the first version of this
  // comment claimed all triple-slot states were "non-empty by construction", which is only
  // true of one of them):
  //   - OBJECT slot: genuinely non-empty by construction. It arises only from a property
  //     pivot in the text or a committed property pill before the caret, and each of those
  //     also makes `hasTripleIntent` true, which is exactly when `tripleSlotSuggestions`
  //     appends the `?` open-slot row. It can never reach this gate.
  //   - PREDICATE slot: non-empty only while the draft is empty or prefixes a known phrase.
  //     A draft matching nothing empties it (the PG8 case above, which WANTS these rows),
  //     and so can the `hasCommittedPropertyPill` backstop a few lines up, which strips
  //     every `triple-property-` row from a list `tripleSlotSuggestions` had populated.
  //   - SUBJECT slot with `hasTripleIntent === false`: reachable and deliberately allowed
  //     through. Typing bare `volcano` in the demo scene is this state — the word matches a
  //     known kind so it self-pills, but the pill ends flush at the caret, so
  //     `computeHasCommittedPillBeforeCaret` is false and the branch returns the entity
  //     candidates alone. Empty results there is a real dead end and gets the teaching rows.
  //     That is only honest once the search has actually come back, hence the
  //     `entitySearchPending` conjunct below.
  //
  // `!entitySearchPending`: an empty `entitySuggestions` means "hasn't come back yet" for
  // the debounce plus the round trip. Substituting teaching rows into that window makes the
  // list grow and collapse under the user's hands and, worse, puts PRESSABLE rows under a
  // fast Enter — running `find <someone else>` for a user who was still typing their term.
  if (
    listBody.length === 0 &&
    remoteProposal.status === "idle" &&
    query.trim().length >= MIN_SEARCH_CHARS &&
    !entitySearchPending
  ) {
    // `searchFailed`: the examples are still worth offering during an outage, but the
    // "No matches for …" note is not — it asserts a result for a search that never
    // finished, right under the banner saying so.
    listBody = noMatchFallback(query, queryContext, { searchFailed: entitySearchError });
  }
  // A phrase that COMPILES leads the list; everything below is refinement, so the described thing belongs at the top where Enter already points.
  if (remoteProposal.status === "ready") {
    return [remoteProposalCandidate(remoteProposal.proposal), ...listBody];
  }
  // PG6 (fix round): a committed entity pill's default action does not wait for the network.
  // Withholding it until the proposal resolved met the card's contract only eventually — a
  // user doing the card's own `volcano ↵ ↵` on a slow connection had their second Enter land
  // in the debounce window, where the leading row was a property and Enter committed one.
  // The row is built from an id `entityLabels` already holds a connector resolve for, which
  // is the whole plan (see `bareRefProposalCandidate`), and carries the SAME id as the
  // resolved row, so the real proposal replaces it in place instead of prepending past it.
  // That removes the shape change this card's race was made of, rather than racing it faster.
  const synthesized = bareRefProposalCandidate(
    query,
    queryContext,
    entityLabels,
    propertyPhrases
  );
  return synthesized ? [synthesized, ...listBody] : listBody;
};
