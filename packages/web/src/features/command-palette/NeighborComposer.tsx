import { GitBranch, Globe, Minus, Plus, Settings2, Tag } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  CandidateRow,
  KeywordChip,
  LockedChip,
  SlotFooter,
  SlotShell,
  slotInputClass,
  useConnectorEntities,
  useListNav,
  type ConnectorSearch,
} from "./slotComposerKit";

import { runQueryCommand } from "@/entities/query/command/runQueryCommand";
import { parseCommandText, type QueryTextContext } from "@/entities/query/command/text";
import {
  suggestNextChunks,
  type ComposerToken,
} from "@/features/scene/query-explorer/composer/composerTokens";
import { CommandList } from "@/shared/ui";

type Direction = "in" | "out" | "both";

const DIRECTIONS: Direction[] = ["both", "out", "in"];
const DIR_GLYPH: Record<Direction, string> = { both: "↔", out: "→", in: "←" };

interface SlotPick {
  /** Canonical grammar contribution, e.g. `kind:Person` / `entity:Q42`. */
  text: string;
  label: string;
  origin: "grammar" | "connector";
}

const iconFor = (pick: SlotPick) => {
  if (pick.origin === "connector") return <Globe className="h-3.5 w-3.5 text-foreground" />;
  if (pick.text.startsWith("entity:"))
    return <GitBranch className="h-3.5 w-3.5 text-muted-foreground" />;
  return <Tag className="h-3.5 w-3.5 text-muted-foreground" />;
};

/**
 * Piecewise neighbor-expansion builder (`highlight <selector> +N neighbor [dir]`); selector candidates come from `suggestNextChunks` merged with live connector entities, and the assembled text runs through `parseCommandText`, the single candidate engine.
 */
export const NeighborComposer = ({
  sourceId,
  context,
  connectorSearch,
  onExit,
  onClose,
}: {
  sourceId: string;
  context: QueryTextContext;
  connectorSearch: ConnectorSearch | undefined;
  onExit: () => void;
  onClose: () => void;
}) => {
  const action = "highlight";
  const [selector, setSelector] = useState<SlotPick | null>(null);
  const [draft, setDraft] = useState("");
  const [depth, setDepth] = useState(1);
  const [direction, setDirection] = useState<Direction>("both");
  const [tuning, setTuning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const actionToken: ComposerToken = useMemo(
    () => ({ id: "action", type: "action", text: action, label: action }),
    []
  );

  // Grammar-derived candidates for the selector slot (only while it's open).
  const grammarPicks = useMemo<SlotPick[]>(() => {
    if (selector) return [];
    return suggestNextChunks(draft, [actionToken], context, 8)
      .filter((chunk) => chunk.section === "source" || chunk.section === "fuzzy")
      .map((chunk) => ({
        text: chunk.token.text,
        label: chunk.token.label,
        origin: "grammar" as const,
      }));
  }, [selector, draft, actionToken, context]);

  const { entities: connectorEntities, loading } = useConnectorEntities(
    selector ? "" : draft,
    connectorSearch
  );

  const picks = useMemo<SlotPick[]>(() => {
    const seen = new Set(grammarPicks.map((p) => p.text));
    return [
      ...grammarPicks,
      ...connectorEntities
        .map<SlotPick>((e) => ({
          text: `entity:${e.id}`,
          label: e.label,
          origin: "connector",
        }))
        .filter((p) => !seen.has(p.text)),
    ];
  }, [grammarPicks, connectorEntities]);

  const lockPick = (pick: SlotPick) => {
    setSelector(pick);
    setDraft("");
  };

  const nav = useListNav(picks.length, (index) => {
    const pick = picks[index];
    if (pick) lockPick(pick);
  });

  useEffect(() => nav.setHighlight(0), [draft, selector]); // eslint-disable-line react-hooks/exhaustive-deps -- back to the first row on a new word or pick only; `nav` is a new object every render
  useEffect(() => inputRef.current?.focus(), [selector]);

  const editSelector = () => {
    setDraft(selector?.label ?? "");
    setSelector(null);
  };

  const run = () => {
    if (!selector) return;
    const dir = direction === "both" ? "" : ` ${direction}`;
    const value = `${action} ${selector.text} +${depth} neighbor${dir}`;
    const candidates = parseCommandText(value, context);
    const best = candidates.find((c) => !c.disabled) ?? candidates[0];
    if (best) {
      for (const command of best.commands) void runQueryCommand(command, { sourceId });
    }
    onClose();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (nav.handle(event)) return;
    if (event.key === "Enter" && selector) {
      event.preventDefault();
      run();
    } else if (event.key === "Backspace" && draft.length === 0) {
      event.preventDefault();
      if (selector) editSelector();
      else onExit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onExit();
    }
  };

  return (
    <>
      <SlotShell loading={loading}>
        <KeywordChip label={action} />
        {selector ? (
          <LockedChip
            label={selector.label}
            title={`${selector.text} · click to change`}
            icon={iconFor(selector)}
            onClick={editSelector}
          />
        ) : null}
        <input
          ref={inputRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={selector ? "↵ run · ⌫ edit" : "Select a kind or entity…"}
          className={slotInputClass}
        />
        {selector && (
          <>
            <KeywordChip label={`+${depth} neighbor`} tone="amber" />
            <button
              type="button"
              onClick={() => setDirection((d) => DIRECTIONS[(DIRECTIONS.indexOf(d) + 1) % 3])}
              title="Cycle direction"
              className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground transition hover:border-primary"
            >
              {DIR_GLYPH[direction]} {direction}
            </button>
            <button
              type="button"
              onClick={() => setTuning((t) => !t)}
              title="Tune depth & direction"
              className="rounded p-1 text-muted-foreground transition hover:bg-muted hover:text-foreground"
            >
              <Settings2 className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </SlotShell>

      {selector && tuning && (
        <div className="flex items-center gap-3 border-b border-border px-4 py-2 text-xs text-muted-foreground">
          <span className="font-mono text-[10px] uppercase text-muted-foreground">depth</span>
          <button
            type="button"
            onClick={() => setDepth((d) => Math.max(1, d - 1))}
            className="rounded border border-border p-0.5 hover:bg-muted"
          >
            <Minus className="h-3 w-3" />
          </button>
          <span className="w-4 text-center font-mono text-foreground">{depth}</span>
          <button
            type="button"
            onClick={() => setDepth((d) => Math.min(5, d + 1))}
            className="rounded border border-border p-0.5 hover:bg-muted"
          >
            <Plus className="h-3 w-3" />
          </button>
          <span className="ml-2 font-mono text-[10px] text-muted-foreground">
            preview: {action} {selector.text} +{depth} neighbor
            {direction === "both" ? "" : ` ${direction}`}
          </span>
        </div>
      )}

      {!selector && (
        <CommandList className="border-t border-border pr-1 [&::-webkit-scrollbar]:hidden">
          {picks.map((pick, index) => (
            <CandidateRow
              key={pick.text}
              selected={index === nav.highlight}
              onHover={() => nav.setHighlight(index)}
              onSelect={() => lockPick(pick)}
              icon={iconFor(pick)}
              label={pick.label}
              trailing={pick.origin === "connector" ? pick.text.replace("entity:", "") : pick.text}
            />
          ))}
          {picks.length === 0 && (
            <div className="px-4 py-6 text-center text-xs text-muted-foreground">
              {draft.trim().length > 0
                ? `No selector matches “${draft.trim()}”.`
                : "Type a kind (e.g. Person) or search an entity."}
            </div>
          )}
        </CommandList>
      )}

      <SlotFooter
        right={
          selector ? (
            <button
              type="button"
              onClick={run}
              className="rounded-md border border-border bg-muted px-2.5 py-1 font-mono text-[10px] text-foreground transition hover:bg-muted"
            >
              ↵ Expand neighbors
            </button>
          ) : (
            <span className="text-[11px] text-muted-foreground">
              Pick a selector to expand from
            </span>
          )
        }
      />
    </>
  );
};
