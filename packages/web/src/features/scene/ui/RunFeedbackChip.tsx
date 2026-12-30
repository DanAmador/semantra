import { Crosshair, Sparkles, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useGraphStore } from "@/entities/brain/store";
import {
  describeLookupRun,
  lookupRunSubjectForResult,
  type LookupRunSubject,
} from "@/entities/query/command/lookupRunFeedback";
import { queryResultRegistry } from "@/entities/query/lib/queryResultRegistryStore";
import { resultIdForNamedQuery } from "@/entities/query/model/namedQuery";
import { useNamedQueryStore } from "@/entities/query/store/namedQueryStore";
import { fitCameraToGraph } from "@/features/scene/camera/fitCameraToGraph";
import { cn } from "@/shared/lib/utils";
import { useCameraControlsStore } from "@/shared/store/cameraControlsStore";
import { IconButton } from "@/shared/ui";

/**
 * A successful run whose result lands off-camera reads as "nothing happened" to a
 * first-timer. This transient chip is the single feedback affordance, driven off
 * the same producer-result registry the auto-frame subscribes to.
 */

export type RunFeedbackVariant = "added" | "highlighted";

export interface RunFeedback {
  text: string;
  variant: RunFeedbackVariant;
}

/**
 * Pure classification of one producer burst into a feedback line: reports node
 * additions, or highlight count when known. Returns null when there's nothing
 * worth announcing. A burst produced by a user lookup (#60) is named in plain
 * words ("Added Ada Lovelace and 23 neighbors") instead of counted, unless other fetches landed
 * in the same burst (then the plain count is the honest line).
 */
export const describeRunFeedback = ({
  prevNodeCount,
  nextNodeCount,
  highlightedCount,
  lookup,
}: {
  prevNodeCount: number;
  nextNodeCount: number;
  highlightedCount?: number;
  /** The user lookup that produced this burst, and how many nodes it returned. */
  lookup?: { subject: LookupRunSubject; resultSize: number };
}): RunFeedback | null => {
  const added = nextNodeCount - prevNodeCount;
  if (added > 0) {
    const named = lookup ? describeLookupRun({ ...lookup, added }) : null;
    if (named) return { text: named, variant: "added" };
    return { text: `Added ${added} node${added === 1 ? "" : "s"}`, variant: "added" };
  }
  if (highlightedCount && highlightedCount > 0) {
    return {
      text: `Highlighted ${highlightedCount} node${highlightedCount === 1 ? "" : "s"}`,
      variant: "highlighted",
    };
  }
  return null;
};

const FEEDBACK_DEBOUNCE_MS = 200;
const FEEDBACK_TTL_MS = 4000;

/** The items the plugin's pane was asked for (`load within`). */
const isVaultItemsResult = (resultId: string): boolean => {
  const query = useNamedQueryStore.getState().queries.find((candidate) => resultIdForNamedQuery(candidate) === resultId);
  if (query?.producer.kind !== "remote") return false;
  const { operation } = query.producer.plan;
  return operation.kind === "load" && operation.within !== undefined;
};

const sceneNodeCount = (): number =>
  useGraphStore.getState().brain?.graph?.order ?? 0;

/**
 * Live feedback state derived from the producer-result registry, debounced so an
 * expand burst collapses into one chip. Only additions are announced live; the
 * registry notify doesn't carry a highlight count, so `highlightedCount` stays undefined here.
 */
export const useRunFeedback = (): { feedback: RunFeedback | null; dismiss: () => void } => {
  const [feedback, setFeedback] = useState<RunFeedback | null>(null);
  const timerRef = useRef<number | null>(null);
  const ttlRef = useRef<number | null>(null);
  const lastCountRef = useRef<number>(0);
  // The latest user lookup seen in the current debounce window (#60), so the flush can name it.
  const lookupRef = useRef<{ subject: LookupRunSubject; resultSize: number; resultId: string } | null>(null);
  // Every fetch result id registered in the current window. If any is not the lookup's own
  // (a restore, a multi-command run), the burst is not one lookup's, so it gets the plain
  // count (#60 review I4). Lens and sink records (highlight, selection, scores) don't count.
  const fetchIdsRef = useRef<Set<string>>(new Set());
  // `remove()`/`clear()` notify without registering, leaving `lastRegistered` stale; only a
  // record not seen before may name the burst (same dedupe as the result auto-frame).
  const lastSeenRecordRef = useRef(queryResultRegistry.lastRegistered);

  useEffect(() => {
    lastCountRef.current = sceneNodeCount();
    lastSeenRecordRef.current = queryResultRegistry.lastRegistered;

    const flush = () => {
      timerRef.current = null;
      const nextNodeCount = sceneNodeCount();
      const prevNodeCount = lastCountRef.current;
      lastCountRef.current = nextNodeCount;
      const named = lookupRef.current;
      const onlyThatLookup =
        named !== null && [...fetchIdsRef.current].every((id) => id === named.resultId);
      const lookup = named && onlyThatLookup ? named : undefined;
      lookupRef.current = null;
      const fetched = [...fetchIdsRef.current];
      fetchIdsRef.current = new Set();
      // What the plugin's pane was asked to show is said by its own line, and swaps with the open note.
      const vaultOnly = fetched.length > 0 && fetched.every(isVaultItemsResult);
      const next = vaultOnly ? null : describeRunFeedback({ prevNodeCount, nextNodeCount, lookup });
      if (!next) return;
      setFeedback(next);
      if (ttlRef.current !== null) window.clearTimeout(ttlRef.current);
      ttlRef.current = window.setTimeout(() => setFeedback(null), FEEDBACK_TTL_MS);
    };

    const schedule = () => {
      const record = queryResultRegistry.lastRegistered;
      if (record && record !== lastSeenRecordRef.current) {
        lastSeenRecordRef.current = record;
        const producerKind = record.provenance?.producerKind;
        if (producerKind === "remote" || producerKind === "compound") {
          fetchIdsRef.current.add(record.resultId);
        }
        const subject = lookupRunSubjectForResult(
          record.resultId,
          useNamedQueryStore.getState().queries
        );
        if (subject) {
          lookupRef.current = { subject, resultSize: record.nodeIds.size, resultId: record.resultId };
          // A lookup is a fetch whatever its record says, so a second lookup also mixes.
          fetchIdsRef.current.add(record.resultId);
        }
      }
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(flush, FEEDBACK_DEBOUNCE_MS);
    };

    const unsubscribe = queryResultRegistry.subscribe(schedule);
    return () => {
      unsubscribe();
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (ttlRef.current !== null) window.clearTimeout(ttlRef.current);
    };
  }, []);

  return { feedback, dismiss: () => setFeedback(null) };
};

interface RunFeedbackChipProps {
  /** Presentational override, omit to derive live from the registry seam. */
  feedback?: RunFeedback | null;
  onDismiss?: () => void;
  /** Optional single-query undo (mint-then-remove). Rendered only when provided. */
  onUndo?: () => void;
  className?: string;
}

export const RunFeedbackChip = ({
  feedback: feedbackProp,
  onDismiss,
  onUndo,
  className,
}: RunFeedbackChipProps) => {
  const live = useRunFeedback();
  // Controlled (prop) vs. live (registry); prop wins so the chip stays testable as pure presentation.
  const controlled = feedbackProp !== undefined;
  const feedback = controlled ? feedbackProp : live.feedback;
  const dismiss = controlled ? onDismiss : live.dismiss;

  const cameraMode = useCameraControlsStore((s) => s.cameraMode);

  if (!feedback) return null;

  // Offer "Fit view" only in manual camera mode when the run grew the scene. The result auto-frame
  // (task 09) shows just the new result; this brings the whole graph back, and acts at once even
  // while that auto-frame is still animating (fitCameraToGraph supersedes it).
  const showFit = cameraMode === "manual" && feedback.variant === "added";

  return (
    <div
      role="status"
      className={cn(
        "pointer-events-auto flex max-w-full items-center gap-2 rounded-full border border-violet-400/30 bg-slate-900/90 py-1 pl-3 pr-1.5 text-[12px] text-slate-100 shadow-lg shadow-black/40 backdrop-blur-sm",
        className
      )}
    >
      <Sparkles className="h-3.5 w-3.5 shrink-0 text-violet-300" />
      <span className="min-w-0 truncate tabular-nums" title={feedback.text}>
        {feedback.text}
      </span>
      {showFit && (
        <button
          type="button"
          onClick={() => fitCameraToGraph(null, { force: true })}
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-violet-200 transition-colors hover:bg-violet-500/20"
        >
          <Crosshair className="h-3 w-3" />
          Fit view
        </button>
      )}
      {onUndo && (
        <button
          type="button"
          onClick={onUndo}
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-slate-300 transition-colors hover:bg-slate-700/60"
        >
          <Undo2 className="h-3 w-3" />
          Undo
        </button>
      )}
      <IconButton
        icon={X}
        label="Dismiss"
        title=""
        size="xs"
        round
        onClick={dismiss}
        className="shrink-0 text-slate-400 hover:bg-slate-700/60"
        iconClassName="h-3 w-3"
      />
    </div>
  );
};
