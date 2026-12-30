import { isActionRow } from "./actionRows";
import { isLocalAnswerRow } from "./localAnswer";
import {
  entityPinOf,
  isOneEnterRow,
  isPendingEntityRow,
  oneEnterFooterText,
  PENDING_ENTITY_FOOTER,
} from "./oneEnterLookup";
import { REMOTE_PROPOSAL_ID } from "./paletteCandidates";
import { DESCRIPTOR_MODE_PREFIX } from "./paletteTemplates";
import { isSceneNodeRow } from "./sceneNodeRows";
import { isVaultNoteRow } from "./startRows";

import { actsUnpicked, type CommandCandidate } from "@/entities/query/command/text";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { cn } from "@/shared/lib/utils";


/**
 * Whether Tab actually does something for the selected row (never advertise a key that's a no-op); mirrors the same branching the Tab `onKeyDown` handler uses, excluding rows that would just discard a resolved id rather than completing anything.
 */
export const isTabMeaningful = (
  activeSuggestion: CommandCandidate | undefined,
  inTripleSlot: boolean,
): boolean =>
  Boolean(
    activeSuggestion &&
      // #60 review I1: a row that still answers an older term takes no key at all.
      !isPendingEntityRow(activeSuggestion) &&
      (activeSuggestion.id.startsWith(DESCRIPTOR_MODE_PREFIX) ||
        // #60: Tab pins any entity row whose lookup can be pinned here, in or out of a slot;
        // never one from another source (review I3), where pinning would corrupt the input.
        entityPinOf(activeSuggestion) !== undefined ||
        activeSuggestion.id === "template-path-disambiguate" ||
        activeSuggestion.id === "template-path" ||
        activeSuggestion.id === "template-select-neighbors" ||
        activeSuggestion.id.startsWith("template-") ||
        (inTripleSlot &&
          (activeSuggestion.id.startsWith("triple-") ||
            // A command-less legacy entity row; a one-Enter row answers to its pin above.
            (activeSuggestion.id.startsWith("wikidata-search:") &&
              !isOneEnterRow(activeSuggestion)))))
  );

/**
 * What the footer says about the selected row.
 *
 * `hint` for every row, because a hint is the row's own one-line explanation — EXCEPT the
 * default-action row, where the two fields are the other way round: its `hint` is the
 * proposal's `canonicalText` (`find human (Q5)`) and its `label` is the sentence
 * ("Bring human into the scene from Wikidata."). PG6 made the footer the palette's single
 * hint surface, so it must not be least informative on the one row this card is about.
 */
const rowFooterText = (activeSuggestion: CommandCandidate): string => {
  // #60: a one-Enter entity row's hint is the entity's description, which the row already
  // shows. The footer's job is what Enter will DO, and Enter runs the lookup it carries.
  if (isPendingEntityRow(activeSuggestion)) return PENDING_ENTITY_FOOTER;
  // #80: the row's hint is the node's kind, which the row shows; the footer says what Enter does.
  if (isSceneNodeRow(activeSuggestion)) return `Select and frame ${activeSuggestion.label}`;
  // These rows say what they do themselves.
  if (isActionRow(activeSuggestion) || isVaultNoteRow(activeSuggestion) || isLocalAnswerRow(activeSuggestion) || activeSuggestion.disabled) return "";
  if (isOneEnterRow(activeSuggestion)) {
    const running = oneEnterFooterText(activeSuggestion);
    if (running) return running;
  }
  return activeSuggestion.id === REMOTE_PROPOSAL_ID
    ? activeSuggestion.label || activeSuggestion.hint || ""
    : activeSuggestion.hint || activeSuggestion.label;
};

/**
 * The footer line for the selected row. N1 (round 3): a guessed row the user has not `picked`
 * does not run on Enter, so the footer says so instead of promising that it will.
 */
export const paletteFooterText = (activeSuggestion: CommandCandidate, picked = true, keys = true): string => {
  const text = rowFooterText(activeSuggestion);
  // `keys` off (a phone, ticket 084): there is no ↑↓ to name, and a tap on a row runs it.
  return keys && !picked && !actsUnpicked(activeSuggestion) ? `${text}. Press ↓, then ↵.` : text;
};

interface PaletteFooterProps {
  tabIsMeaningful: boolean;
  power: boolean;
  setPower: (power: boolean) => void;
  activeSuggestion: CommandCandidate | undefined;
  /** Whether the user moved to `activeSuggestion` themselves (`resolvePaletteSelection`). */
  activePicked?: boolean;
}

/** Visual shortcuts footer + selected-row metadata preview. */
export const PaletteFooter = ({
  tabIsMeaningful,
  power,
  setPower,
  activeSuggestion,
  activePicked = true,
}: PaletteFooterProps) => {
  // Tab is named only where it does something, and only for a keyboard; a phone's footer keeps the Power button and the row's own line (ticket 084).
  const keys = !useIsPhone();
  return (
  <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-xs">
    <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
      {keys && tabIsMeaningful && (
        <>
      <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-mono text-[10px]">Tab</kbd> Complete
        </>
      )}
      {/* Power/streamline dial: a presentation gate, not a mode fork; toggling flips viewportControlsStore.power, which reorders the same list post-rank. */}
      <button
        type="button"
        aria-pressed={power}
        title="Show the words you can type, and @names of queries"
        onClick={() => setPower(!power)}
        className={cn(
          "rounded border px-1.5 py-0.5 text-[11px] transition-colors max-sm:min-h-11 max-sm:px-3",
          keys && tabIsMeaningful && "ml-1.5",
          power
            ? "border-primary bg-primary/10 text-foreground"
            : "border-border text-muted-foreground hover:text-foreground"
        )}
      >
        Query syntax
      </button>
    </div>
    {activeSuggestion && (
      <div
        data-testid="palette-footer-hint"
        // The full line on hover when a long name still clips (#60 review M1).
        title={paletteFooterText(activeSuggestion, activePicked, keys)}
        // #76: prose in the UI sans font; the key legend on the left stays mono.
        className="min-w-0 max-w-[360px] truncate text-[11px] text-muted-foreground"
      >
        {paletteFooterText(activeSuggestion, activePicked, keys)}
      </div>
    )}
  </div>
  );
};
