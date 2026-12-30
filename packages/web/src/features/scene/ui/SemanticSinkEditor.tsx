import {
  ChevronDown,
  MousePointer2,
  Pin,
  Type,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { MathUtils } from "three";
import { useShallow } from "zustand/react/shallow";

import { useQueryProjection } from "@/entities/query/lib/useQueryProjection";
import { VECTOR_HOST } from "@/entities/query/lib/wikidataVectorClient";
import { selectActiveQueryId } from "@/entities/query/model/queryProjection";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import {
  deriveSinkResultDisplay,
  sinkResultEntry,
  useSemanticQueryResultStore,
} from "@/entities/query/store/semanticQueryResultStore";
import { useQueryNodeAttributes } from "@/features/interaction/hooks";
import { useSinkSelectionStore } from "@/features/interaction/state/sinkSelectionStore";
import type { SemanticShellFieldParams } from "@/features/scene/graph/simulation/domain/forceEngine/forceParams";
import { useSinkErrorStore } from "@/features/scene/graph/simulation/state";
import {
  isRowLabelActive,
  toggleRowLabel,
} from "@/features/scene/query-explorer/registry/rowLabelCommands";
import { RowProjectionControl } from "@/features/scene/query-explorer/registry/RowProjectionControl";
import { useQueryRegistry } from "@/features/scene/query-explorer/registry/useQueryRegistry";
import { SemanticResultTable } from "@/features/scene/query-explorer/SemanticResultTable";
import {
  countSinksWithMembers,
  runArrangeSinks,
} from "@/features/scene/ui/arrangeSinksCommand";
import { classifySinkError } from "@/features/scene/ui/semanticSinkErrorState";
import {
  patchSemanticSink,
  patchSemanticSinkShell,
  removeSemanticSink,
} from "@/features/scene/ui/semanticSinkInteractions";
import {
  resolveSemanticSinkEditorSnapshot,
  SEMANTIC_SINK_SPEC_ID,
} from "@/features/scene/ui/semanticSinkModel";
import { SinkErrorNotice } from "@/features/scene/ui/SinkErrorNotice";
import { useBackoffCountdown } from "@/features/scene/ui/useBackoffCountdown";
import { sinkNames } from "@/shared/lib/sinkNames";
import { cn } from "@/shared/lib/utils";
import { useSimulationConfigStore } from "@/shared/store";
import type { SemanticShellSinkDescriptor } from "@/shared/types/forces";
import {
  Button,
  ColorPicker,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Slider,
  TextField,
} from "@/shared/ui";

const EMPTY_SINKS: SemanticShellSinkDescriptor<unknown>[] = [];

const useSemanticSinkEditorState = (targetId: string | null) => {
  const sinks = useSimulationConfigStore(
    useShallow((state) => {
      const spec = state.getForceSpecById(SEMANTIC_SINK_SPEC_ID);
      const params = (spec?.params ?? {}) as SemanticShellFieldParams;
      return params.sinks ?? EMPTY_SINKS;
    }),
  );
  const sinkError = useSinkErrorStore((state) =>
    targetId ? state.errorBySinkId.get(targetId) : undefined,
  );

  return resolveSemanticSinkEditorSnapshot(targetId, sinks, sinkError);
};

export const SemanticSinkEditor = ({
  targetId,
  onClose,
  showHeader = true,
  compact = false,
}: {
  targetId: string | null;
  onClose?: () => void;
  showHeader?: boolean;
  compact?: boolean;
}) => {
  const state = useSemanticSinkEditorState(targetId);

  const handleDeselect = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      useSinkSelectionStore.getState().selectSink(null);
      onClose?.();
    },
    [onClose],
  );

  const handleRemove = useCallback(
    (event: React.MouseEvent) => {
      event.stopPropagation();
      if (!targetId) return;
      removeSemanticSink(targetId);
      useSinkSelectionStore.getState().selectSink(null);
      onClose?.();
    },
    [targetId, onClose],
  );

  const handleQueryChange = useCallback(
    (next: string) => {
      if (!targetId) return;
      patchSemanticSink(targetId, { queryText: next });
    },
    [targetId],
  );

  const handleColorChange = useCallback(
    (next: number) => {
      if (!targetId) return;
      patchSemanticSink(targetId, { color: next });
    },
    [targetId],
  );

  const handleThresholdChange = useCallback(
    (value: number[]) => {
      if (!targetId) return;
      const next = value[0] ?? state.threshold01;
      patchSemanticSink(targetId, { threshold01: MathUtils.clamp(next, 0, 1) });
    },
    [targetId, state.threshold01],
  );

  const handleRadiusChange = useCallback(
    (value: number[]) => {
      if (!targetId) return;
      const next = value[0] ?? state.radius01;
      patchSemanticSinkShell(targetId, {
        radius01: MathUtils.clamp(next, 0, 1),
      });
    },
    [targetId, state.radius01],
  );

  // "Arrange sinks" is an explicit action, never continuous. Places sinks by
  // embedding-space overlap; command logic lives in arrangeSinksCommand.ts, this
  // component just owns the `arranging` UI state and orchestrates the call.
  const semanticEntries = useSemanticQueryResultStore((s) => s.entries);
  const sinksWithMembers = useMemo(
    () => countSinksWithMembers(semanticEntries),
    [semanticEntries],
  );
  const [arranging, setArranging] = useState(false);

  const handleArrangeSinks = useCallback(async () => {
    await runArrangeSinks(setArranging);
  }, []);

  if (!targetId || !state.sink) {
    return (
      <div className="text-[11px] text-muted-foreground">
        No {sinkNames().semantic.toLowerCase()} selected.
      </div>
    );
  }

  return (
    <div className={compact ? "space-y-2" : "space-y-3"}>
      {showHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {sinkNames().semantic}
          </div>
          <div className="flex items-center gap-1">
            {sinksWithMembers >= 2 && (
              <button
                type="button"
                className="rounded border border-border bg-muted/40 px-2 py-0.5 text-[10px] text-foreground hover:bg-accent disabled:opacity-50"
                onClick={() => void handleArrangeSinks()}
                disabled={arranging}
                title={sinkNames().arrangeHint}
              >
                {arranging ? "Arranging…" : `Arrange ${sinkNames().many}`}
              </button>
            )}
            <button
              type="button"
              className="rounded border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[10px] text-destructive hover:bg-destructive/20"
              onClick={handleRemove}
            >
              Remove
            </button>
            {onClose && (
              <button
                type="button"
                className="rounded border border-border bg-muted/40 px-2 py-0.5 text-[10px] text-foreground hover:bg-accent"
                onClick={handleDeselect}
              >
                Close
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center gap-2">
        <TextField
          value={state.queryText}
          onChange={handleQueryChange}
          onCommit={handleQueryChange}
          placeholder="Topic or phrase"
          className="min-w-0 flex-1"
          inputClassName="text-[11px]"
          mono
        />
        <ColorPicker
          value={state.colorValue}
          onChange={handleColorChange}
          compact
          className="mb-0"
        />
      </div>

      <SemanticSinkToggles targetId={targetId} />

      <SinkErrorNotice error={classifySinkError(state.sinkError)} />

      <SemanticSinkFieldControls
        threshold01={state.threshold01}
        radius01={state.radius01}
        onThresholdChange={handleThresholdChange}
        onRadiusChange={handleRadiusChange}
      />

      <SemanticSinkMatchesSection targetId={targetId} defaultOpen={!compact} />
    </div>
  );
};

/**
 * Compact toggle rail for a sink's underlying query, the same affordances a
 * {@link QueryRow} exposes on hover (activate as click target, label its nodes,
 * pin them, project its neighborhood), surfaced inline in the sink editor. The
 * sink's query is registered with `sinkId === targetId`, so we look up its
 * {@link QueryListItem} from the registry and drive the shared row commands.
 */
const SemanticSinkToggles = ({ targetId }: { targetId: string }) => {
  const items = useQueryRegistry();
  const item = useMemo(
    () => items.find((i) => i.sinkId === targetId),
    [items, targetId],
  );

  const activeQueryId = useQueryProjection(selectActiveQueryId);
  const setActiveQuery = useNamedQueryStore((s) => s.setActiveQuery);
  const isSolicitingLabels = useNamedQueryStore((s) =>
    item ? isRowLabelActive(item, s.queries) : false,
  );
  const { isPinned, togglePin } = useQueryNodeAttributes(item?.nodeIds ?? []);

  if (!item) return null;

  const isActive = activeQueryId === item.id;

  return (
    <div className="flex items-center gap-0.5">
      <Button
        size="sm"
        variant="ghost"
        className={cn(
          "h-6 w-6 shrink-0 p-0 transition-colors",
          isActive ? "text-violet-400" : "text-slate-500 hover:text-violet-400",
        )}
        onClick={() => setActiveQuery(isActive ? null : item.id)}
        aria-pressed={isActive}
        aria-label={isActive ? "Deactivate query" : "Activate query"}
        title={
          isActive ? "Active query. Click to deactivate" : "Make active query"
        }
      >
        <MousePointer2 className="h-3 w-3" />
      </Button>
      <Button
        size="sm"
        variant="ghost"
        className={cn(
          "h-6 w-6 shrink-0 p-0 transition-colors",
          isSolicitingLabels
            ? "text-emerald-400"
            : "text-slate-500 hover:text-emerald-400",
        )}
        onClick={() => toggleRowLabel(item)}
        aria-pressed={isSolicitingLabels}
        aria-label={
          isSolicitingLabels
            ? `Hide labels for this ${sinkNames().one}'s nodes`
            : `Show labels for this ${sinkNames().one}'s nodes`
        }
        title={
          isSolicitingLabels
            ? "Labels on. Click to hide"
            : `Show labels for this ${sinkNames().one}'s nodes`
        }
      >
        <Type className="h-3 w-3" />
      </Button>
      {item.nodeIds.length > 0 && (
        <Button
          size="sm"
          variant="ghost"
          className={cn(
            "h-6 w-6 shrink-0 p-0 transition-colors",
            isPinned
              ? "text-cyan-400 hover:text-cyan-300"
              : "text-slate-500 hover:text-cyan-400",
          )}
          onClick={togglePin}
          aria-pressed={isPinned}
          aria-label={isPinned ? `Unpin ${sinkNames().one} nodes` : `Pin ${sinkNames().one} nodes`}
          title={isPinned ? "Pinned. Click to unpin" : `Pin ${sinkNames().one} nodes`}
        >
          <Pin className="h-3 w-3" />
        </Button>
      )}
      <RowProjectionControl item={item} />
    </div>
  );
};

const SemanticSinkFieldControls = ({
  threshold01,
  radius01,
  onThresholdChange,
  onRadiusChange,
}: {
  threshold01: number;
  radius01: number;
  onThresholdChange: (value: number[]) => void;
  onRadiusChange: (value: number[]) => void;
}) => (
  <div className="space-y-2 rounded-md border border-border bg-muted/40 p-2">
    <div className="flex items-center gap-2.5 text-[11px]">
      <span className="w-16 shrink-0 font-medium text-muted-foreground">How close</span>
      <div className="min-w-0 flex-1 py-1">
        <Slider
          thumbLabel="How close"
          value={[threshold01]}
          onValueChange={onThresholdChange}
          min={0}
          max={1}
          step={0.01}
        />
      </div>
      <span className="w-9 shrink-0 text-right font-mono text-foreground">
        {Math.round(threshold01 * 100)}%
      </span>
    </div>
    <div className="flex items-center gap-2.5 text-[11px]">
      <span className="w-16 shrink-0 font-medium text-muted-foreground">Size</span>
      <div className="min-w-0 flex-1 py-1">
        <Slider
          thumbLabel="Size"
          value={[radius01]}
          onValueChange={onRadiusChange}
          min={0}
          max={1}
          step={0.01}
        />
      </div>
      <span className="w-9 shrink-0 text-right font-mono text-foreground">
        {Math.round(radius01 * 100)}%
      </span>
    </div>
  </div>
);

const SemanticSinkMatchesSection = ({
  targetId,
  defaultOpen = true,
}: {
  targetId: string;
  defaultOpen?: boolean;
}) => {
  const entry = useSemanticQueryResultStore(
    (state) => sinkResultEntry(state.entries, targetId),
  );
  const cooldownSeconds = useBackoffCountdown(VECTOR_HOST);
  const [open, setOpen] = useState(defaultOpen);
  const display = deriveSinkResultDisplay(
    entry,
    cooldownSeconds > 0
      ? { untilTs: Date.now() + cooldownSeconds * 1000 }
      : null,
  );
  const fetchingSources =
    entry?.statuses.filter((status) => status.status === "fetching").length ??
    0;

  // Tri-state: `unavailable` when the score failed with nothing cached, `stale (n)`
  // when serving last-known matches during an outage, otherwise the scored count.
  const matchesLabel =
    display?.kind === "waiting"
      ? "Matches (waiting)"
      : display?.kind === "unavailable"
      ? "Matches (unavailable)"
      : display?.kind === "stale"
        ? `Matches (${display.count}, stale)`
        : `Matches (${display?.kind === "scored" ? display.count : 0})`;
  const activityLabel =
    fetchingSources > 0
      ? `${matchesLabel} · updating…`
      : matchesLabel;

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="flex h-auto w-full items-center justify-between whitespace-normal rounded-md border border-border bg-muted/40 px-2 py-1.5 text-[10px] uppercase tracking-wide text-muted-foreground hover:text-foreground">
        <span
          className={
            fetchingSources > 0 ? "animate-pulse text-primary" : undefined
          }
        >
          {activityLabel}
        </span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 transition-transform ${open ? "" : "-rotate-90"}`}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <SemanticResultTable
          rows={entry?.rows ?? []}
          threshold01={Number(entry?.descriptor.params.threshold01 ?? 0.35)}
          title="Matches in view"
          subtitle={
            fetchingSources > 0
              ? "Updating scores…"
              : `Only items in view are pulled by this ${sinkNames().one}.`
          }
          maxRows={16}
          sceneOnly
          showProject={false}
        />
      </CollapsibleContent>
    </Collapsible>
  );
};
