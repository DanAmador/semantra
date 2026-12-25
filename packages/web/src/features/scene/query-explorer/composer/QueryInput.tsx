import { CornerDownLeft, Loader2, Search, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import React from "react";

import { describeSource, describeTraversalEffect } from "../describe";

import type { RenderNode } from "./composerSegments";
import type { ComposerTokenType } from "./composerTokens";
import type { ComposerState } from "./useComposerState";

import type { QueryTextStatement } from "@/entities/query/command/text";
import { PHONE_HIT_AREA } from "@/shared/lib/phoneHitArea";
import { cn } from "@/shared/lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/shared/ui";



const TOKEN_STYLE: Record<ComposerTokenType, string> = {
  action: "bg-violet-500/25 text-violet-100 ring-1 ring-inset ring-violet-400/40",
  source: "bg-sky-500/25 text-sky-100 ring-1 ring-inset ring-sky-400/40",
  effector: "bg-emerald-500/25 text-emerald-100 ring-1 ring-inset ring-emerald-400/40",
  edge: "bg-emerald-500/25 text-emerald-100 ring-1 ring-inset ring-emerald-400/40",
  "set-op": "bg-amber-400/30 text-amber-50 ring-1 ring-inset ring-amber-300/60",
  text: "bg-slate-600/30 text-slate-200 ring-1 ring-inset ring-slate-500/40",
  // Triple grammar (opt-in): property reads distinctly from source (rose, not
  // sky); an open `?` slot is a dashed outline, not a fill.
  property: "bg-rose-500/25 text-rose-100 ring-1 ring-inset ring-rose-400/40",
  open: "bg-transparent text-slate-400 border border-dashed border-slate-500/50",
};

const GROUP_STYLE = [
  "bg-violet-300/[0.06] ring-violet-400/25",
  "bg-sky-300/[0.06] ring-sky-400/25",
  "bg-emerald-300/[0.06] ring-emerald-400/25",
];

const SET_OP_LEGEND = [
  { glyph: "¬", label: "not", note: "exclude" },
  { glyph: "∩", label: "and", note: "intersect" },
  { glyph: "∪", label: "or", note: "union" },
];

const FLOW =
  "whitespace-pre-wrap break-words text-xs leading-6 font-normal tracking-normal [font-family:inherit]";

const isParenSource = (source: string): boolean => source === "(" || source === ")";

const getSegmentDescription = (
  segment: RenderNode,
  statement: QueryTextStatement | undefined,
  segments: RenderNode[]
): string => {
  if (segment.kind !== "pill") return "";
  const { category, source, label } = segment.token;

  if (category === "action") {
    if (statement && statement.source) {
      return describeTraversalEffect({
        action: statement.action ?? "highlight",
        source: statement.source,
        effectors: statement.effectors ?? [],
      });
    }
    return `${label} action`;
  }

  if (category === "source") {
    if (source.startsWith("kind:") || source.startsWith("entity:")) {
      const val = source.split(":")[1] || "";
      return describeSource({ kind: "byKind", nodeKind: val });
    }
    if (source.startsWith("has:")) {
      const val = source.split(":")[1] || "";
      return describeSource({ kind: "byEdge", edgeType: val });
    }
    if (source.startsWith("@")) {
      const val = source.slice(1);
      return describeSource({ kind: "byQueryResult", queryId: val });
    }
    return describeSource({ kind: "byKind", nodeKind: source });
  }

  if (category === "effector") {
    const effectorSegments = segments.filter(
      (s) => s.kind === "pill" && s.token.category === "effector"
    );
    const index = effectorSegments.indexOf(segment);
    if (statement && statement.effectors && statement.effectors[index]) {
      const effector = statement.effectors[index];
      switch (effector.kind) {
        case "neighbors": {
          const dir = effector.direction === "both" ? "" : ` ${effector.direction}`;
          return `traverse ${effector.depth} hop${effector.depth === 1 ? "" : "s"}${dir}`;
        }
        case "filter":
          return `filter where ${effector.attr} ${effector.op} ${effector.value}`;
        default:
          return label;
      }
    }
    return label;
  }

  if (category === "set-op") {
    if (source === "¬") return "exclude (not)";
    if (source === "∩") return "intersection (and)";
    if (source === "∪") return "union (or)";
    return `${label} operator`;
  }

  return label;
};

export interface QueryInputProps {
  state: Pick<
    ComposerState,
    | "best"
    | "textareaRef"
    | "segments"
    | "focused"
    | "value"
    | "renderTree"
    | "onChange"
    | "syncCaret"
    | "setFocused"
    | "runnable"
    | "run"
    | "slots"
    | "hasSetAlgebra"
  >;
  onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  runLabel?: string;
  selectorOnly?: boolean;
  ghost?: string;
  /** Hand the text to the query planner; with it, an Ask button sits at the input's end. */
  onAsk?: () => void;
  isAsking?: boolean;
  /** Signal focus ring for the empty Scene's card; the pop-up palette keeps its default look. */
  focusTone?: "default" | "signal";
}

export const QueryInput = ({
  state,
  onKeyDown,
  placeholder,
  runLabel = "run",
  selectorOnly = false,
  ghost,
  onAsk,
  isAsking = false,
  focusTone = "default",
}: QueryInputProps) => {
  const renderNode = (node: RenderNode): ReactNode => {
    if (node.kind === "group") {
      const tone = GROUP_STYLE[node.depth % GROUP_STYLE.length];
      return (
        <span
          key={`grp-${node.range[0]}`}
          className={cn(
            "rounded-[4px] ring-1 ring-inset [box-decoration-break:clone]",
            tone
          )}
        >
          {node.children.map(renderNode)}
        </span>
      );
    }
    if (node.kind === "pill") {
      if (node.token.category === "text" && isParenSource(node.token.source)) {
        return (
          <span key={`paren-${node.range[0]}`} className="text-violet-300/70">
            {node.token.source}
          </span>
        );
      }

      const statement = state.best?.program?.statements?.[0];
      const desc = getSegmentDescription(node, statement, state.segments);

      const source = node.token.source;
      const splitAt = node.token.refId ? source.lastIndexOf(" (") : -1;

      const pillContent = (
        <span
          key={`pill-${node.range[0]}`}
          onClick={(e) => {
            e.stopPropagation();
            const textarea = state.textareaRef.current;
            if (textarea) {
              textarea.focus();
              textarea.setSelectionRange(node.range[0], node.range[1]);
            }
          }}
          className={cn(
            "pointer-events-auto cursor-pointer [box-decoration-break:clone]",
            node.token.category === "set-op" ? "rounded-full" : "rounded-[3px]",
            TOKEN_STYLE[node.token.category]
          )}
        >
          {splitAt > 0 ? (
            <>
              {source.slice(0, splitAt)}
              <span className="opacity-60">{source.slice(splitAt)}</span>
            </>
          ) : (
            source
          )}
        </span>
      );

      if (desc) {
        return (
          <TooltipProvider key={`tooltip-prov-${node.range[0]}`} delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                {pillContent}
              </TooltipTrigger>
              <TooltipContent className="bg-slate-900 border border-slate-800 text-xs px-2 py-1.5 rounded text-slate-200 max-w-xs shadow-md">
                {desc}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        );
      }

      return pillContent;
    }
    return <span key={`gap-${node.range[0]}`}>{node.text}</span>;
  };

  return (
    <div
      data-focus-tone={focusTone}
      className={cn(
        "rounded-xl border transition-colors",
        focusTone === "signal"
          ? cn(
              "bg-background/60",
              state.focused
                ? "border-ring ring-2 ring-ring/20"
                : "border-border"
            )
          : cn(
              "bg-slate-900/60",
              state.focused
                ? "border-violet-500/60 shadow-[0_0_0_1px_rgba(139,92,246,0.25)]"
                : "border-slate-800"
            )
      )}
    >
      <div
        // A phone's touch floor is 40px (ticket semantra/scene-ux/100): the row is that high around the one-line
        // field (its text metrics are the field's own, 078), and a tap on the row's padding focuses the field.
        onClick={(event) => {
          if (event.target === event.currentTarget) state.textareaRef.current?.focus();
        }}
        className="flex items-start gap-1.5 px-2.5 py-2 max-sm:min-h-[40px] max-sm:py-[10px]"
      >
        <Search
          className={cn(
            "mt-1 h-3.5 w-3.5 shrink-0 transition-colors",
            focusTone === "signal"
              ? "text-muted-foreground"
              : state.focused
                ? "text-violet-300"
                : "text-slate-500"
          )}
        />
        <div className="relative min-w-0 flex-1">
          <div
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-0 overflow-hidden",
              focusTone === "signal" ? "text-foreground" : "text-slate-200",
              FLOW
            )}
          >
            {state.value === "" ? (
              <span className={focusTone === "signal" ? "text-muted-foreground" : "text-slate-600"}>
                {placeholder ??
                  "Build a query: type or pick parts (kind:Person, +1 neighbor, not (selected))"}
              </span>
            ) : (
              state.renderTree.map(renderNode)
            )}
            {ghost && <span className={focusTone === "signal" ? "text-muted-foreground" : "text-slate-600"}>{ghost}</span>}
            {"\u200B"}
          </div>
          <textarea
            ref={state.textareaRef}
            rows={1}
            value={state.value}
            spellCheck={false}
            aria-label="Query composer"
            onChange={state.onChange}
            onSelect={state.syncCaret}
            onKeyDown={onKeyDown}
            onFocus={() => state.setFocused(true)}
            onBlur={() => state.setFocused(false)}
            className={cn(
              "relative block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-transparent focus:outline-none focus:ring-0",
              focusTone === "signal" ? "caret-foreground" : "caret-violet-300",
              FLOW
            )}
          />
        </div>
        {state.runnable ? (
          <button
            type="button"
            onMouseDown={(event) => {
              event.preventDefault();
              state.run();
            }}
            className={cn(
              "mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border border-violet-500/60 bg-violet-500/15 px-2 py-0.5 text-[10px] font-medium text-violet-200 transition hover:bg-violet-500/25",
              PHONE_HIT_AREA
            )}
          >
            <CornerDownLeft className="h-3 w-3" />
            {runLabel}
          </button>
        ) : (
          !selectorOnly &&
          state.slots.hasAction === false &&
          state.value.trim() !== "" && (
            <span className="mt-1 shrink-0 text-[9px] text-slate-600">
              add an action to run
            </span>
          )
        )}
        {onAsk && (
          <TooltipProvider delayDuration={300}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Ask in plain words"
                  disabled={isAsking || state.value.trim() === ""}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    onAsk();
                  }}
                  className={cn(
                    "mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md border border-sky-500/50 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-200 transition hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-transparent disabled:text-slate-500",
                    PHONE_HIT_AREA
                  )}
                >
                  {isAsking ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  Ask
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-[260px] text-[11px]">
                Describe what you want to see, like “a timeline where each release grows the graph”. ⌘↵
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </div>

      {state.hasSetAlgebra && state.value.trim() !== "" && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-white/5 px-2.5 py-1 text-[9px] text-slate-500">
          <span className="uppercase tracking-wide text-slate-600">scope</span>
          {SET_OP_LEGEND.map((op) => (
            <span key={op.label} className="inline-flex items-center gap-1">
              <span className="font-mono text-amber-300/90">{op.glyph}</span>
              <span className="text-amber-200/80">{op.label}</span>
              <span className="text-slate-600">{op.note}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1">
            <span className="font-mono text-violet-300/80">( )</span>
            <span className="text-slate-600">group</span>
          </span>
        </div>
      )}
    </div>
  );
};
