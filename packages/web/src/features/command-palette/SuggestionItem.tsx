import {
  Brain,
  Circle,
  Compass,
  Database,
  EyeOff,
  FileText,
  GitBranch,
  HelpCircle,
  Loader2,
  MessageCircle,
  Route,
  Sparkles,
  type LucideIcon,
} from "lucide-react";

import { actionOfRow } from "./actionRows";
import { CHIP_CLASS } from "./commandChips";
import { isLocalAnswerRow } from "./localAnswer";
import { isBrandedEntityRow, isOneEnterRow, isPendingEntityRow, lookedUpBy } from "./oneEnterLookup";
import { isSceneNodeRow } from "./sceneNodeRows";
import { isVaultNoteRow } from "./startRows";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { type CommandCandidate } from "@/entities/query/command/text";
import { isImportedDatasetId } from "@/entities/query/lib/importedConnector/identity";
import { isAskRow } from "@/features/query-planner/askRow";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { isEmbedded } from "@/shared/host/currentHost";
import { onPointerMoved } from "@/shared/lib/dom";
import { cn } from "@/shared/lib/utils";
import { Badge, CommandItem } from "@/shared/ui";

/** The row's one icon: what it is, in the quiet colour every row's icon has. */
const iconOf = (suggestion: CommandCandidate): LucideIcon => {
  const action = actionOfRow(suggestion);
  if (action) return action.icon;
  if (isSceneNodeRow(suggestion)) return isEmbedded() ? FileText : Circle;
  if (isEmbedded() && isImportedDatasetId(lookedUpBy(suggestion)?.sourceId)) return FileText;
  if (isVaultNoteRow(suggestion)) return FileText;
  if (isAskRow(suggestion)) return MessageCircle;
  if (isLocalAnswerRow(suggestion)) return Route;
  if (suggestion.id.startsWith("template-")) return HelpCircle;

  const { commands } = suggestion;
  // Icon comes from the plan's operation kind, not a sniff of the row's label (connector names don't belong in feature code).
  const remote = commands.find(
    (command): command is Extract<QueryCommand, { family: "remote" }> => command.family === "remote"
  );
  if (remote) {
    switch (remote.proposal.plan.operation.kind) {
      case "lookup":
      case "match":
      case "load":
        return Database;
      case "path":
        return Route;
      case "semantic":
        return Brain;
    }
  }
  // A sink is source-agnostic, so it has no remote plan to read a kind from.
  if (commands.some((c) => c.family === "traversal" && c.kind === "applyEffect" && c.producer?.kind === "sink")) return Brain;
  if (suggestion.chips.some((c) => c.kind === "effector" && c.label.includes("neighbor")) || suggestion.label.includes("neighbor")) return Compass;
  if (commands.some((c) => c.family === "traversal" && (c.kind === "hideKind" || c.kind === "showKind"))) return EyeOff;
  return suggestion.group === "Structural" ? Sparkles : GitBranch;
};

/**
 * A hint split into its data literal and its prose (#76: prose reads in the UI sans font,
 * monospace is for ids, counts and code). A connector entity row's hint is
 * `<id> · <description>`; the id is read off the row's own lookup entity, never guessed from
 * the text, so any other hint is all prose.
 */
const hintParts = (suggestion: CommandCandidate): { literal?: string; prose: string } => {
  const hint = suggestion.hint ?? "";
  for (const command of suggestion.commands) {
    if (command.family !== "remote") continue;
    const { operation } = command.proposal.plan;
    if (operation.kind !== "lookup") continue;
    const prefix = `${operation.entity.id} · `;
    if (hint.startsWith(prefix)) return { literal: operation.entity.id, prose: hint.slice(prefix.length) };
  }
  return { prose: hint };
};

const KEY_CLASS = "shrink-0 rounded border border-border bg-muted px-1 font-mono text-[10px] text-muted-foreground";
/** A row's key cap; a phone has no keys to name (ticket 084), so it shows none there. */
const RowKey = ({ children }: { children: string }) => (useIsPhone() ? null : <kbd className={KEY_CLASS}>{children}</kbd>);

export const SuggestionItem = ({
  suggestion,
  selected,
  onRun,
  onHover,
  busy,
}: {
  suggestion: CommandCandidate;
  selected: boolean;
  onRun: (suggestion: CommandCandidate) => void;
  onHover: () => void;
  busy?: boolean;
}) => {
  const Icon = busy ? Loader2 : iconOf(suggestion);
  const keys = actionOfRow(suggestion)?.keys;
  // A starter is read by its hint, a search hit by the name of what it found.
  const hintIsName = suggestion.id.startsWith("template-");
  const lookup = lookedUpBy(suggestion);
  // In a vault every such row is a note: where it is from goes without saying.
  const plainNote = isEmbedded() && lookup !== undefined && lookup.depth <= 1 && isImportedDatasetId(lookup.sourceId);
  const brings = plainNote || isBrandedEntityRow(suggestion) || suggestion.id.startsWith("wikidata-search:") ? lookup : undefined;
  const { literal, prose } = plainNote ? { literal: undefined, prose: "" } : hintParts(suggestion);
  return (
    <CommandItem
      value={suggestion.id}
      aria-selected={selected}
      className={cn(
        "flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1 text-left text-sm text-foreground data-[selected=true]:bg-foreground/10 max-sm:min-h-11 [@media(pointer:coarse)]:min-h-11",
        selected ? "bg-foreground/10" : "hover:bg-foreground/5",
        // #60 review I1: rows for the previous text, held until the newer search lands.
        isPendingEntityRow(suggestion) && "opacity-50"
      )}
      onSelect={() => onRun(suggestion)}
      // A disabled row (e.g. `noMatchFallback`'s "No matches for …" note) must not steal
      // keyboard-Enter by way of a mouse hover: hovering it would still call `onHover` →
      // `followIndex`, after which Enter silently no-ops because the row isn't runnable.
      onMouseMove={suggestion.disabled ? undefined : onPointerMoved(onHover)}
      disabled={busy || suggestion.disabled}
    >
      <Icon aria-hidden="true" className={cn("h-4 w-4 shrink-0 text-muted-foreground", busy && "animate-spin")} />

      {hintIsName ? null : <span className="min-w-0 flex-1 truncate">{brings?.label ?? suggestion.label}</span>}

      {(brings ? [] : suggestion.chips ?? []).filter((chip) => hintIsName || chip.label !== suggestion.label).slice(0, 3).map((chip, index) => (
        <Badge
          key={`${chip.kind}:${chip.label}:${index}`}
          variant="outline"
          className={cn("hidden shrink-0 px-1.5 py-0.5 sm:inline-flex", CHIP_CLASS)}
        >
          {chip.label}
        </Badge>
      ))}
      {literal || prose ? (
        <span className={cn("text-xs text-muted-foreground", hintIsName ? "min-w-0 flex-1 truncate" : "max-w-[50%] shrink-0 truncate")}>
          {literal && <span className="mr-1.5 font-mono text-[10px]">{literal}</span>}
          <span>{prose}</span>
        </span>
      ) : null}
      {keys ? <RowKey>{keys}</RowKey> : null}
      {/* The Ask row's key, on the row itself: it asks whatever row is selected. */}
      {isAskRow(suggestion) && <RowKey>{selected && suggestion.resolution !== "fuzzy" ? "↵" : "⌘↵"}</RowKey>}
      {/* #60: the row Enter will run says what comes with it. Selected row only: the promise is
          about the Enter key, and repeating it on every result would be noise. */}
      {selected && isOneEnterRow(suggestion) && (
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {suggestion.resolution === "fuzzy" ? null : <kbd className={cn("mr-1", KEY_CLASS)}>↵</kbd>}
          with neighbors
        </span>
      )}
    </CommandItem>
  );
};
