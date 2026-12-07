import {
  Brain,
  Circle,
  Compass,
  Database,
  EyeOff,
  GitBranch,
  HelpCircle,
  Loader2,
  Sparkles,
} from "lucide-react";

import { getChipStyles } from "./commandChips";
import { isOneEnterRow, isPendingEntityRow } from "./oneEnterLookup";
import { isSceneNodeRow } from "./sceneNodeRows";

import type { QueryCommand } from "@/entities/query/command/queryCommand";
import { type CommandCandidate } from "@/entities/query/command/text";
import { isAskRow } from "@/features/query-planner/askRow";
import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { onPointerMoved } from "@/shared/lib/dom";
import { cn } from "@/shared/lib/utils";
import {
  Badge,
  CommandItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/shared/ui";


const getCandidateIcon = (suggestion: CommandCandidate, busy?: boolean) => {
  if (busy) {
    return <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-500" />;
  }

  const commands = suggestion.commands;

  if (isSceneNodeRow(suggestion)) {
    return <Circle className="h-3.5 w-3.5 text-violet-300" />;
  }

  if (suggestion.id.startsWith("template-")) {
    return <HelpCircle className="h-3.5 w-3.5 text-slate-400" />;
  }

  // Icon comes from the plan's operation kind, not a sniff of the row's label (connector names don't belong in feature code).
  const remote = commands.find(
    (command): command is Extract<QueryCommand, { family: "remote" }> =>
      command.family === "remote"
  );
  if (remote) {
    switch (remote.proposal.plan.operation.kind) {
      case "lookup":
      case "match":
      case "load":
        return <Database className="h-3.5 w-3.5 text-emerald-400" />;
      case "path":
        return <Compass className="h-3.5 w-3.5 text-amber-500" />;
      case "semantic":
        return <Brain className="h-3.5 w-3.5 text-violet-400" />;
    }
  }

  const isNeighbor =
    suggestion.chips.some((c) => c.kind === "effector" && c.label.includes("neighbor")) ||
    suggestion.label.includes("neighbor");
  const isHideShow = commands.some(
    (c) => c.family === "traversal" && (c.kind === "hideKind" || c.kind === "showKind")
  );
  // A sink is source-agnostic, so it has no remote plan to read a kind from.
  const isSink = commands.some(
    (c) => c.family === "traversal" && c.kind === "applyEffect" && c.producer?.kind === "sink"
  );

  if (isSink) {
    return <Brain className="h-3.5 w-3.5 text-violet-400" />;
  }
  if (isNeighbor) {
    return <Compass className="h-3.5 w-3.5 text-amber-500" />;
  }
  if (isHideShow) {
    return <EyeOff className="h-3.5 w-3.5 text-violet-300" />;
  }
  if (suggestion.group === "Structural") {
    return <Sparkles className="h-3.5 w-3.5 text-violet-400" />;
  }

  return <GitBranch className="h-3.5 w-3.5 text-slate-500" />;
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

/** The Ask row's key cap; a phone has no keys to name (ticket 084), so it shows none there. */
const AskKey = () =>
  useIsPhone() ? null : (
    <kbd className="ml-auto shrink-0 rounded border border-slate-700 bg-slate-900 px-1 font-mono text-[10px] text-slate-300">⌘↵</kbd>
  );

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
}) => (
  <CommandItem
    value={suggestion.id}
    aria-selected={selected}
    className={cn(
      "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-all duration-150 border",
      selected
        ? "border-violet-500/30 bg-violet-500/10 text-slate-100 shadow-[inset_0_1px_0_0_rgba(139,92,246,0.1)]"
        : "border-transparent text-slate-400 hover:text-slate-200",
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
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="flex items-center justify-center shrink-0 cursor-help p-0.5 rounded hover:bg-slate-800/40">
          {getCandidateIcon(suggestion, busy)}
        </div>
      </TooltipTrigger>
      <TooltipContent side="right">
        {isSceneNodeRow(suggestion)
          ? "Node in this Scene"
          : suggestion.group === "Structural"
            ? "Structural Command"
            : "Traversal Command"}
      </TooltipContent>
    </Tooltip>

    {!suggestion.id.startsWith("template-") && !suggestion.id.startsWith("wikidata-search:") && (
      <span className="min-w-0 flex-1 truncate">{suggestion.label}</span>
    )}

    {suggestion.chips?.slice(0, 3).map((chip, index) => (
      <Badge
        key={`${chip.kind}:${chip.label}:${index}`}
        variant="outline"
        className={cn("hidden shrink-0 px-1.5 py-0.5 sm:inline-flex", getChipStyles(chip.kind))}
      >
        {chip.label}
      </Badge>
    ))}
    {suggestion.hint && (() => {
      const { literal, prose } = hintParts(suggestion);
      return (
        <span className={cn(
          "text-[11px]",
          (suggestion.id.startsWith("template-") || suggestion.id.startsWith("wikidata-search:"))
            ? "min-w-0 flex-1 truncate text-slate-300"
            : "text-slate-500"
        )}>
          {literal && (
            <span className="mr-1.5 font-mono text-[10px] text-slate-500">{literal}</span>
          )}
          <span>{prose}</span>
        </span>
      );
    })()}
    {/* The Ask row's key, on the row itself: it asks whatever row is selected. */}
    {isAskRow(suggestion) && <AskKey />}
    {/* #60: the row Enter will run says what comes with it. Selected row only: the promise is
        about the Enter key, and repeating it on every result would be noise. */}
    {selected && isOneEnterRow(suggestion) && (
      <span className="ml-auto shrink-0 text-[11px] text-slate-400">
        <kbd className="mr-1 rounded border border-slate-700 bg-slate-900 px-1 font-mono text-[10px] text-slate-300">↵</kbd>
        with neighbors
      </span>
    )}
  </CommandItem>
);
