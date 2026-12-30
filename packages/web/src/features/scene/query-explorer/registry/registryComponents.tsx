import { AlertTriangle, Check, Clock, Loader2 } from "lucide-react";
import { useSyncExternalStore } from "react";

import { isNeverRunEngineRow, ROW_ICON, rowKind } from "./queryRowGlyph";
import type { QueryListItem } from "./useQueryRegistry";

import { VECTOR_HOST } from "@/entities/query/lib/wikidataVectorClient";
import {
  deriveSinkResultDisplay,
  useSemanticQueryResultStore,
} from "@/entities/query/store/semanticQueryResultStore";
import * as backoffGate from "@/shared/api/backoffGate";
import { cn } from "@/shared/lib/utils";

/** A count in words (ticket 072): "4 nodes", "1 link", never the engine's "4n" or "2e". */
const countWords = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const nodeCountText = (nodes: number, links = 0): string =>
  links > 0 ? `${countWords(nodes, "node", "nodes")} · ${countWords(links, "link", "links")}` : countWords(nodes, "node", "nodes");

const LANE_ICON_COLOR: Record<string, string> = {
  select: "text-violet-400",
  highlight: "text-amber-400",
  dim: "text-slate-300",
  hide: "text-rose-400",
  pipeline: "text-sky-400",
  rag: "text-violet-400",
  semantic: "text-violet-400",
  loadAll: "text-violet-400",
  sink: "text-fuchsia-400",
};

interface RowToggleIconProps {
  item: QueryListItem;
  onToggle: (next: boolean) => void;
}

/** The on/off affordance folded into the row's left icon: enabled is a filled colored glyph, disabled a desaturated outline. Rows that can't be parked render a static indicator instead. */
export const RowToggleIcon = ({ item, onToggle }: RowToggleIconProps) => {
  const Icon = ROW_ICON[rowKind(item)];
  const enabledColor = LANE_ICON_COLOR[item.badge] ?? "text-sky-400";

  if (!item.canToggleEnabled) {
    return (
      <Icon className={cn("h-3.5 w-3.5 shrink-0", item.enabled ? enabledColor : "text-muted-foreground opacity-60")} aria-hidden />
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle(!item.enabled);
      }}
      className={cn(
        "shrink-0 transition-colors hover:opacity-80",
        item.enabled ? enabledColor : "text-slate-600"
      )}
      aria-pressed={item.enabled}
      // The icon is the whole button, so `title` alone left this with no accessible
      // name: title is announced inconsistently across screen readers, and there is
      // no text node to fall back to (WCAG 4.1.2). aria-label carries the name;
      // title stays as the sighted-hover tooltip.
      aria-label={item.enabled ? `Disable ${item.label}` : `Enable ${item.label}`}
      title={
        item.enabled ? `Disable ${item.label}` : `Enable ${item.label}`
      }
    >
      <Icon
        className={cn("h-3.5 w-3.5", !item.enabled && "opacity-80")}
        strokeWidth={item.enabled ? 2.25 : 1.5}
      />
    </button>
  );
};

interface StatusPipProps {
  item: QueryListItem;
}

export const StatusPip = ({ item }: StatusPipProps) => {
  // PG5: a selection/system-origin row that never ran announces no status at all — see
  // `isNeverRunEngineRow`. The row still lists, it just stops leaking "not run".
  if (isNeverRunEngineRow(item)) {
    return null;
  }
  if (item.status === "running") {
    return (
      <span className="inline-flex items-center gap-1 text-sky-300">
        <Loader2 className="h-3 w-3 animate-spin" />
        running
      </span>
    );
  }
  // A sink row's count chip is honest about outages: a failed/host-down score
  // is `unavailable` / `stale (n)`, never the ambiguous bare `✓ 0n`.
  if (item.sinkId) {
    return <SinkStatusPip sinkId={item.sinkId} fallbackCount={item.count} />;
  }
  if (item.status === "error") {
    return (
      <span className="inline-flex items-center gap-1 text-rose-300">
        <AlertTriangle className="h-3 w-3" />
        error
      </span>
    );
  }
  if (item.status === "idle") {
    return (
      <span className="inline-flex items-center gap-1 text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full bg-slate-600" />
        {item.type === "structural" ? "preview" : "idle"}
      </span>
    );
  }
  // An appearance binding that hasn't resolved anything yet: a neutral pip,
  // never the emerald `✓ 0n` that reads as a successful empty run.
  if (item.status === "not-run") {
    return (
      <span className="inline-flex items-center gap-1 text-slate-400">
        <span className="h-1.5 w-1.5 rounded-full bg-slate-600" />
        not run
      </span>
    );
  }
  // A row that ran and resolved to genuinely nothing (no nodes, no edges) reads
  // as failure if it just prints the bare `0n` next to a success check — that is
  // the exact "queries don't work" first-impression bug (PG3). The count itself is
  // untouched here: a structural row's count is the size of its registered result
  // set (useQueryRegistry.ts:278), not `status.count`. Only the display changes.
  const isZeroResult = item.count === 0 && !(item.edgeCount && item.edgeCount > 0);
  if (isZeroResult) {
    return (
      <span
        className="inline-flex items-center gap-1 text-emerald-300"
        title="This query completed but added no nodes to the scene."
      >
        <Check className="h-3 w-3" />
        no new nodes
      </span>
    );
  }
  const countText = nodeCountText(item.count, item.edgeCount ?? 0);
  return (
    <span className="inline-flex items-center gap-1 tabular-nums text-emerald-300">
      <Check className="h-3 w-3" />
      {countText}
    </span>
  );
};

const useVectorCooldownUntil = (): number =>
  useSyncExternalStore(
    backoffGate.subscribe,
    () => backoffGate.getState(VECTOR_HOST)?.untilTs ?? 0
  );

/**
 * The count chip for a semantic-sink row. Derives the sink's honest tri-state
 * from the stored result entry + the live {@link VECTOR_HOST} cooldown, so a
 * failed/service-down score reads as `unavailable` or `stale (n)`, not `✓ 0n`.
 */
const SinkStatusPip = ({
  sinkId,
  fallbackCount,
}: {
  sinkId: string;
  fallbackCount: number;
}) => {
  const entry = useSemanticQueryResultStore(
    (state) => state.entries[`semantic:sink:${sinkId}`]
  );
  const cooldownUntil = useVectorCooldownUntil();
  const display = deriveSinkResultDisplay(
    entry,
    cooldownUntil > 0 ? { untilTs: cooldownUntil } : null
  );

  // No entry yet (sink hasn't run this session): plain count.
  if (!display) {
    return (
      <span className="inline-flex items-center gap-1 tabular-nums text-emerald-300">
        <Check className="h-3 w-3" />
        {nodeCountText(fallbackCount)}
      </span>
    );
  }

  if (display.kind === "waiting") {
    return (
      <span
        className="inline-flex items-center gap-1 text-sky-300"
        title="Similar is still reading your notes. This query scores them when it is done."
      >
        <Clock className="h-3 w-3" />
        Waiting for Similar
      </span>
    );
  }

  if (display.kind === "unavailable") {
    return (
      <span
        className="inline-flex items-center gap-1 text-amber-300"
        title="Similarity service is unavailable, so scores can't be computed right now."
      >
        <AlertTriangle className="h-3 w-3" />
        unavailable
      </span>
    );
  }

  if (display.kind === "stale") {
    return (
      <span
        className="inline-flex items-center gap-1 tabular-nums text-amber-300"
        title={
          display.since
            ? `Cached scores from ${new Date(display.since).toLocaleString()}. The service is unavailable, so these are the last-known matches.`
            : "Cached scores. The service is unavailable, so these are the last-known matches."
        }
      >
        <Clock className="h-3 w-3" />
        {nodeCountText(display.count)} · stale
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 tabular-nums text-emerald-300">
      <Check className="h-3 w-3" />
      {nodeCountText(display.count)}
    </span>
  );
};

