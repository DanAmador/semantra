import { ArrowRight, Search } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";

import {
  LockedChip,
  SlotFooter,
  slotInputClass,
  useConnectorEntities,
  useListNav,
  type ConnectorSearch,
  type EntityPick,
  type LocalEntity,
} from "./slotComposerKit";

import { inAppScope } from "@/shared/host/appScope";
import { cn } from "@/shared/lib/utils";

// PathComposer-only slot machinery; `NeighborComposer` uses only the genuinely shared primitives in `slotComposerKit`.

/** Merged slot candidates for `draft`: loaded graph nodes first (instant), then live connector matches (debounced), deduped by id. */
const useSlotCandidates = (
  draft: string,
  localEntities: LocalEntity[],
  connectorSearch: ConnectorSearch | undefined
): { picks: EntityPick[]; loading: boolean; connectorStale: boolean } => {
  const {
    entities: connectorEntities,
    loading,
    stale: connectorStale,
  } = useConnectorEntities(draft, connectorSearch);

  const local = useMemo(() => {
    const q = draft.trim().toLowerCase();
    if (q.length === 0) return [];
    return localEntities
      .filter((e) => e.label.toLowerCase().includes(q))
      .slice(0, 6)
      .map<EntityPick>((e) => ({ id: e.id, label: e.label, origin: "graph" }));
  }, [draft, localEntities]);

  const picks = useMemo(() => {
    const seen = new Set(local.map((p) => p.id));
    return [
      ...local,
      ...connectorEntities
        .filter((e) => !seen.has(e.id))
        .map<EntityPick>((e) => ({ ...e, origin: "connector" })),
    ];
  }, [local, connectorEntities]);

  return { picks, loading, connectorStale };
};

export interface EntitySetReturn {
  picks: EntityPick[];
  setPicks: (picks: EntityPick[]) => void;
  addPick: (pick: EntityPick) => void;
  removePick: (id: string) => void;
  candidates: EntityPick[];
  loading: boolean;
  /** The connector half of `candidates` still answers an OLDER draft (a newer search is out). */
  connectorStale: boolean;
  draft: string;
  setDraft: (draft: string) => void;
  clearDraft: () => void;
  nav: ReturnType<typeof useListNav>;
}

/** Owns ONE set of resolved `EntityPick[]` + the active draft + merged candidate resolution; `addPick` dedups and clears the draft, `nav` is a `useListNav` over the candidates. */
export const useEntitySet = (
  localEntities: LocalEntity[],
  connectorSearch: ConnectorSearch | undefined
): EntitySetReturn => {
  const [picks, setPicks] = useState<EntityPick[]>([]);
  const [draft, setDraft] = useState("");

  const { picks: candidates, loading, connectorStale } = useSlotCandidates(
    draft,
    localEntities,
    connectorSearch
  );

  const addPick = useCallback((pick: EntityPick) => {
    setPicks((prev) => {
      if (prev.some((p) => p.id === pick.id)) return prev; // dedup
      return [...prev, pick];
    });
    setDraft("");
  }, []);

  const removePick = useCallback((id: string) => {
    setPicks((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const clearDraft = useCallback(() => setDraft(""), []);

  const nav = useListNav(candidates.length, (index) => {
    const candidate = candidates[index];
    if (candidate) addPick(candidate);
  });

  // Reset nav highlight when draft or candidates change
  useEffect(() => {
    nav.setHighlight(0);
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps -- back to the first row on a new word only; `nav` is a new object every render

  return {
    picks,
    setPicks,
    addPick,
    removePick,
    candidates,
    loading,
    connectorStale,
    draft,
    setDraft,
    clearDraft,
    nav,
  };
};

/** Props for a single "side" (From or To) of a multi-entity slot row. */
export interface EntityPillRowProps {
  /** Optional leading element (e.g. a KeywordChip or ArrowRight icon). */
  leading?: ReactNode;
  /** The entity set returned by `useEntitySet`. */
  set: EntitySetReturn;
  /** Icon factory for each pick's origin ("graph" | "connector"). */
  pickIcon: (origin: EntityPick["origin"]) => ReactNode;
  placeholder: string;
  /** Whether this row is the currently focused side. */
  active: boolean;
  onFocus: () => void;
  inputRef?: Ref<HTMLInputElement>;
  /** Called AFTER the nav and kit key handling; caller uses this for Escape, global Enter, cross-row Backspace navigation, etc. */
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  /**
   * Called after the keyboard pinned a candidate (Enter or Tab on the highlighted row), with
   * the key and whether Shift was held, so the caller can decide what happens next (#77: the
   * path composer's Enter moves on to the target, or runs the path; Shift+Enter stays).
   */
  onPicked?: (pick: EntityPick, key: { key: string; shiftKey: boolean }) => void;
}

/** Renders a labeled row: optional leading element, locked entity pills (each removable), then a trailing active `<input>`, with its own arrow/Enter/comma/Backspace handling before delegating to `onKeyDown`. */
export const EntityPillRow = ({
  leading,
  set,
  pickIcon,
  placeholder,
  active,
  onFocus,
  inputRef: externalRef,
  onKeyDown: callerKeyDown,
  onPicked,
}: EntityPillRowProps) => {
  const internalRef = useRef<HTMLInputElement>(null);
  const ref = externalRef ?? internalRef;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // With an empty draft, Enter must fall through to the caller (advance/commit), or a stale candidate list re-locks its highlighted entry instead.
    const draftEmpty = set.draft.trim().length === 0;
    const isCommitKey = event.key === "Enter" || event.key === "Tab";
    if (!draftEmpty && isCommitKey) {
      const candidate = set.candidates[set.nav.highlight];
      if (candidate) {
        event.preventDefault();
        // A connector row that still answers the PREVIOUS draft is never pinned: a fast
        // Enter there would pick what the user typed before, not what they typed.
        if (candidate.origin === "connector" && set.connectorStale) return;
        set.addPick(candidate);
        onPicked?.(candidate, { key: event.key, shiftKey: event.shiftKey });
        return;
      }
    }
    if (!(draftEmpty && isCommitKey) && set.nav.handle(event)) return;

    // Comma: add highlighted candidate without advancing.
    if (event.key === ",") {
      const candidate = set.candidates[set.nav.highlight];
      if (candidate) {
        event.preventDefault();
        set.addPick(candidate);
        return;
      }
      // No candidate: silently swallow the comma (don't type it).
      event.preventDefault();
      return;
    }

    // Backspace on empty draft: pop the last pill.
    if (event.key === "Backspace" && set.draft.length === 0) {
      const last = set.picks[set.picks.length - 1];
      if (last) {
        event.preventDefault();
        set.removePick(last.id);
        return;
      }
      // No pills left, let caller handle (e.g. exit to previous row).
    }

    callerKeyDown?.(event);
  };

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
      {leading}
      {set.picks.map((pick) => (
        <LockedChip
          key={pick.id}
          label={pick.label}
          title={`${pick.id} · click to remove`}
          icon={pickIcon(pick.origin)}
          onClick={() => {
            set.removePick(pick.id);
            // The chip unmounts with the click, dropping focus to <body>;
            // without this, the user's next keystrokes go nowhere.
            if (ref && "current" in ref) ref.current?.focus();
          }}
        />
      ))}
      <input
        ref={ref}
        value={set.draft}
        onChange={(e) => set.setDraft(e.target.value)}
        onFocus={onFocus}
        onKeyDown={handleKeyDown}
        placeholder={set.picks.length === 0 ? placeholder : "Add more…"}
        className={cn(slotInputClass, !active && "opacity-50")}
      />
    </div>
  );
};

/** A removable pill shown in the confirm tray, grouped by `group` (e.g. "from"/"to") for display. */
export interface ConfirmPill {
  id: string;
  label: string;
  /** Display group, e.g. "from" | "to". */
  group: string;
  icon?: ReactNode;
}

interface PendingConfirm<TCommand> {
  command: TCommand;
  pills: ConfirmPill[];
}

export interface DraftConfirmReturn<TDraft, TCommand> {
  stage: "compose" | "confirm";
  pending: PendingConfirm<TCommand> | null;
  /** Synthesizes a command from `draft`; if `synthesize` returns null, stays in "compose", otherwise stores the result and moves to "confirm". */
  commit: (draft: TDraft) => void;
  /** Removes a pill from the tray and re-derives the command from the surviving pills ("no stale command"); cancels back to compose if the result is now invalid. */
  removePill: (id: string, group: string, reduceDraft: (pills: ConfirmPill[]) => TDraft) => void;
  /** Run the pending command via the provided executor, then call `onDone`. */
  confirm: (
    executor: (command: TCommand) => Promise<void>,
    onDone: () => void
  ) => Promise<void>;
  /** Return to compose stage without running. */
  cancel: () => void;
  /** Whether a confirm action is currently in-flight. */
  confirming: boolean;
}

/** Generic compose -> confirm tray state machine; `synthesize` is the ONLY mode-specific code, everything else (stage, prune, confirm) is shared. */
export const useDraftConfirm = <TDraft, TCommand>(
  synthesize: (draft: TDraft) => { command: TCommand; pills: ConfirmPill[] } | null
): DraftConfirmReturn<TDraft, TCommand> => {
  const [stage, setStage] = useState<"compose" | "confirm">("compose");
  const [pending, setPending] = useState<PendingConfirm<TCommand> | null>(null);
  const [confirming, setConfirming] = useState(false);

  const commit = useCallback(
    (draft: TDraft) => {
      const result = synthesize(draft);
      if (!result) return; // invalid, stay in compose
      setPending(result);
      setStage("confirm");
    },
    [synthesize]
  );

  const removePill = useCallback(
    (id: string, group: string, reduceDraft: (pills: ConfirmPill[]) => TDraft) => {
      setPending((prev) => {
        if (!prev) return prev;
        const remaining = prev.pills.filter(
          (p) => !(p.id === id && p.group === group)
        );
        // Re-derive a draft from surviving pills and re-synthesize.
        const newDraft = reduceDraft(remaining);
        const result = synthesize(newDraft);
        if (!result) {
          // Command is no longer valid, return to compose.
          setStage("compose");
          return null;
        }
        return result;
      });
    },
    [synthesize]
  );

  const confirm = useCallback(
    async (executor: (command: TCommand) => Promise<void>, onDone: () => void) => {
      if (!pending) return;
      setConfirming(true);
      try {
        await executor(pending.command);
      } finally {
        setConfirming(false);
      }
      onDone();
    },
    [pending]
  );

  const cancel = useCallback(() => {
    setStage("compose");
    setPending(null);
  }, []);

  return { stage, pending, commit, removePill, confirm, cancel, confirming };
};

export interface ConfirmTrayProps {
  pills: ConfirmPill[];
  onRemovePill: (id: string, group: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  confirming?: boolean;
  /** e.g. "beam" | "strict", shown in the summary line */
  mode?: string;
}

/** In-palette confirm stage: From/To pills with a count summary line, each removable, primary Confirm button and Esc Cancel; same visual shell as compose, no modal. */
export const ConfirmTray = ({
  pills,
  onRemovePill,
  onConfirm,
  onCancel,
  confirming = false,
  mode,
}: ConfirmTrayProps) => {
  const fromPills = pills.filter((p) => p.group === "from");
  const toPills = pills.filter((p) => p.group === "to");

  // Keyboard: Enter → confirm, Escape → cancel
  useEffect(() => {
    const handler = inAppScope((e: KeyboardEvent) => {
      if (e.key === "Enter") { e.preventDefault(); onConfirm(); }
      if (e.key === "Escape") { e.preventDefault(); onCancel(); }
    });
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onConfirm, onCancel]);

  const summary = `${fromPills.length} → ${toPills.length} · 1 search${mode ? ` · ${mode}` : ""}`;

  return (
    <div className="flex flex-col gap-0">
      {/* Header */}
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
        <span className="font-mono text-[10px] text-muted-foreground uppercase tracking-wider">
          Confirm path search
        </span>
      </div>

      {/* Pill groups */}
      <div className="flex flex-col gap-3 px-4 py-4">
        {/* From pills */}
        <div className="flex items-start gap-2">
          <span className="w-10 shrink-0 font-mono text-[10px] text-muted-foreground pt-1">
            FROM
          </span>
          <div className="flex flex-wrap gap-1.5">
            {fromPills.map((p) => (
              <LockedChip
                key={`${p.group}:${p.id}`}
                label={p.label}
                icon={p.icon}
                onClick={() => onRemovePill(p.id, p.group)}
                title={`Remove ${p.label}`}
              />
            ))}
            {fromPills.length === 0 && (
              <span className="text-[11px] text-destructive">
                No starts. Cancel and add at least one
              </span>
            )}
          </div>
        </div>

        {/* Arrow separator */}
        <div className="flex items-center gap-2 pl-12">
          <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
        </div>

        {/* To pills */}
        <div className="flex items-start gap-2">
          <span className="w-10 shrink-0 font-mono text-[10px] text-muted-foreground pt-1">
            TO
          </span>
          <div className="flex flex-wrap gap-1.5">
            {toPills.map((p) => (
              <LockedChip
                key={`${p.group}:${p.id}`}
                label={p.label}
                icon={p.icon}
                onClick={() => onRemovePill(p.id, p.group)}
                title={`Remove ${p.label}`}
              />
            ))}
            {toPills.length === 0 && (
              <span className="text-[11px] text-destructive">
                No targets. Cancel and add at least one
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Summary + footer */}
      <SlotFooter
        right={
          <div className="flex items-center gap-3">
            <span className="font-mono text-[10px] text-muted-foreground">{summary}</span>
            <button
              type="button"
              onClick={onCancel}
              className="rounded-md border border-border bg-muted px-2.5 py-1 font-mono text-[10px] text-muted-foreground transition hover:bg-accent"
            >
              Esc Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={confirming || fromPills.length === 0 || toPills.length === 0}
              className="rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1 font-mono text-[10px] text-foreground transition hover:bg-primary/20 disabled:pointer-events-none disabled:opacity-40"
            >
              {confirming ? "Searching…" : "↵ Confirm"}
            </button>
          </div>
        }
      />
    </div>
  );
};
