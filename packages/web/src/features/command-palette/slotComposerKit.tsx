import { Loader2, Search, X } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useIsPhone } from "@/shared/hooks/useIsPhone";
import { useDebouncedAbortable } from "@/shared/hooks/useDebouncedAbortable";
import { onPointerMoved } from "@/shared/lib/dom";
import { cn } from "@/shared/lib/utils";
import { CommandItem } from "@/shared/ui";

/** An entity resolved live from a connector's `searchEntities` capability. */
export interface ConnectorEntity {
  id: string;
  label: string;
  description?: string;
}

/** Live entity resolution against a connector; returns entities, not commands, since a composer wants a *reference*, not a runnable command to unwrap. */
export type ConnectorSearch = (input: {
  query: string;
  signal: AbortSignal;
}) => Promise<ConnectorEntity[]>;

/** Debounced, abortable live-entity search against a connector, shared by every slot composer that resolves entities not yet loaded into the graph. */
export const useConnectorEntities = (
  draft: string,
  connectorSearch: ConnectorSearch | undefined
): { entities: ConnectorEntity[]; loading: boolean; stale: boolean } => {
  const [entities, setEntities] = useState<ConnectorEntity[]>([]);
  const [loading, setLoading] = useState(false);
  // The draft the current `entities` answer. They outlive a draft change for the debounce
  // plus the round trip, so a caller that commits on Enter can tell "results for what you
  // typed" from "results for what you typed before" (#77, the #60 review I1 lesson).
  const [answered, setAnswered] = useState<string | null>(null);

  useDebouncedAbortable(
    Boolean(connectorSearch) && draft.trim().length >= 3,
    async (signal) => {
      if (!connectorSearch) return;
      try {
        const results = await connectorSearch({ query: draft, signal });
        if (signal.aborted) return;
        setEntities(results);
        setAnswered(draft);
      } catch {
        if (!signal.aborted) {
          setEntities([]);
          setAnswered(draft);
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    () => {
      setEntities([]);
      setAnswered(null);
      setLoading(false);
    },
    [connectorSearch, draft],
    { onStart: () => setLoading(true) },
  );

  return { entities, loading, stale: entities.length > 0 && answered !== draft };
};

/** One endpoint candidate, normalized across local-graph and connector sources. */
export interface EntityPick {
  id: string;
  label: string;
  description?: string;
  origin: "graph" | "connector";
}

/** A node already present in the scene graph, the instant (offline) slot source. */
export interface LocalEntity {
  id: string;
  label: string;
  type?: string | null;
}

// Shared primitives for the palette's piecewise "slot composers" (path, neighbor, ...): a chip-row of locked tokens + one active `<input>` over a keyboard-navigable candidate list.

/** Bordered chip-row that stands in for the palette's text input. */
export const SlotShell = ({
  children,
  loading,
}: {
  children: ReactNode;
  loading?: boolean;
}) => (
  <div className="flex items-center gap-2 border-b border-border px-3 py-3">
    <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
    {children}
    {loading && (
      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
    )}
  </div>
);

/** A monospace verb/keyword chip (e.g. `path`, `+1 neighbor`). */
export const KeywordChip = ({
  label,
  tone = "violet",
}: {
  label: string;
  tone?: "violet" | "amber";
}) => (
  <span
    className={cn(
      "rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase",
      tone === "violet"
        ? "border-primary/40 bg-primary/10 text-foreground"
        : "border-border bg-muted text-foreground"
    )}
  >
    {label}
  </span>
);

/** A locked, editable token chip, click to reclaim the slot. */
export const LockedChip = ({
  label,
  title,
  icon,
  onClick,
}: {
  label: string;
  title?: string;
  icon?: ReactNode;
  onClick?: () => void;
}) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    className="group inline-flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2 py-1 font-mono text-xs text-foreground transition hover:border-primary"
  >
    {icon}
    {label}
    {onClick && <X className="h-3 w-3 opacity-40 group-hover:opacity-90" />}
  </button>
);

export const slotInputClass =
  "min-w-[120px] flex-1 bg-transparent font-mono text-sm text-foreground placeholder:text-muted-foreground focus:outline-none";

/** One candidate row in a slot's suggestion list. */
export const CandidateRow = ({
  selected,
  onHover,
  onSelect,
  icon,
  label,
  detail,
  trailing,
}: {
  selected: boolean;
  /** The pointer really moved onto the row (`onPointerMoved`). */
  onHover: () => void;
  onSelect: () => void;
  icon?: ReactNode;
  label: ReactNode;
  detail?: ReactNode;
  trailing?: ReactNode;
}) => (
  <CommandItem
    value={typeof label === "string" ? label : undefined}
    aria-selected={selected}
    onMouseMove={onPointerMoved(onHover)}
    onSelect={onSelect}
    className={cn(
      "flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-sm",
      selected
        ? "border-primary/40 bg-primary/10 text-foreground"
        : "border-transparent text-muted-foreground"
    )}
  >
    {icon && <span className="shrink-0">{icon}</span>}
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {detail && (
      // Capped so a long description can never squeeze the entity's label
      // out of the row (it was collapsing titles to "S…" or nothing).
      // #76: a description is prose (sans); the trailing id below stays mono.
      <span className="min-w-0 max-w-[55%] truncate text-[11px] text-muted-foreground">
        {detail}
      </span>
    )}
    {trailing && (
      <span className="shrink-0 font-mono text-[9px] text-muted-foreground">{trailing}</span>
    )}
  </CommandItem>
);

/** Keyboard list navigation shared by every slot composer; returns `handle`, which returns true when it consumed the event so the caller can still own Backspace/Escape. */
export const useListNav = (count: number, onCommit: (index: number) => void) => {
  const [highlight, setHighlight] = useState(0);
  const handle = (event: React.KeyboardEvent): boolean => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((h) => Math.min(h + 1, count - 1));
      return true;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
      return true;
    }
    if ((event.key === "Enter" || event.key === "Tab") && count > 0) {
      event.preventDefault();
      onCommit(highlight);
      return true;
    }
    return false;
  };
  return { highlight, setHighlight, handle };
};

/** Standard footer hint strip for slot composers. A phone has no keys to name (ticket 084), so its strip is the right side alone. */
export const SlotFooter = ({ right }: { right: ReactNode }) => {
  const keys = !useIsPhone();
  return (
    <div className={cn("flex items-center border-t border-border bg-popover px-4 py-2.5 text-xs", keys ? "justify-between" : "justify-end")}>
      {keys && (
        <div className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
          <kbd className="rounded border border-border bg-muted px-1 py-0.5 text-muted-foreground">↑↓</kbd> Navigate
          <kbd className="ml-1.5 rounded border border-border bg-muted px-1 py-0.5 text-muted-foreground">↵</kbd> Select
          <kbd className="ml-1.5 rounded border border-border bg-muted px-1 py-0.5 text-muted-foreground">⌫</kbd> Back
        </div>
      )}
      {right}
    </div>
  );
};
