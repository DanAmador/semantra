import { Route, X } from "lucide-react";
import { useEffect, useState } from "react";

import { PathEndField } from "./PathEndField";

import { useGraphStore } from "@/entities/brain/store";
import { isPathEndFieldUp } from "@/features/interaction/lib/pathEndWait";
import { useInteractivePathStore } from "@/features/interaction/state/interactivePathStore";
import { inAppScope } from "@/shared/host/appScope";
import { cn } from "@/shared/lib/utils";

/**
 * Fixed top-center banner announcing path-mode: which slot is active, an explicit
 * Cancel, and an acknowledged Esc exit ("Path cancelled"). Reads only the transient
 * gesture store; never mints or mutates a query itself.
 */

export type PathBannerPhase = "pick-start" | "pick-end" | "cancelled";

export interface PathBannerState {
  phase: PathBannerPhase;
  message: string;
}

/**
 * Pure banner state from the armed gesture. Returns null when the mode is idle
 * and no cancel decay is in flight. Exported so the slot-progression copy is
 * unit-tested without a DOM or the canvas.
 */
export const describePathBanner = ({
  isActive,
  startLabel,
  cancelling,
}: {
  isActive: boolean;
  startLabel?: string | null;
  cancelling?: boolean;
}): PathBannerState | null => {
  if (cancelling) {
    return { phase: "cancelled", message: "Path cancelled" };
  }
  if (!isActive) return null;
  if (startLabel) {
    return {
      phase: "pick-end",
      message: `Start: ${startLabel} → pick an end node · Esc cancels`,
    };
  }
  return {
    phase: "pick-start",
    message: "Pick a start node → then an end node · Esc cancels",
  };
};

const CANCEL_DECAY_MS = 1200;

export const PathModeBanner = ({ className }: { className?: string }) => {
  const isActive = useInteractivePathStore((s) => s.isActive);
  const startNodeId = useInteractivePathStore((s) => s.startNodeId);
  const deactivate = useInteractivePathStore((s) => s.deactivate);
  const brain = useGraphStore((s) => s.brain);

  // Brief acknowledgment that a cancel actually happened (vs. silent exit).
  const [cancelling, setCancelling] = useState(false);

  const startLabel =
    startNodeId && brain.graph.hasNode(startNodeId)
      ? String(brain.graph.getNodeAttribute(startNodeId, "label") ?? startNodeId)
      : startNodeId;

  const cancel = () => {
    if (!isActive) return;
    deactivate();
    setCancelling(true);
  };

  // Esc cancels the armed gesture from anywhere on the canvas.
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = inAppScope((event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
    });
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `cancel` is a new function every render and only reads the store
  }, [isActive]);

  // Let the "Path cancelled" note decay after a beat.
  useEffect(() => {
    if (!cancelling) return;
    const id = window.setTimeout(() => setCancelling(false), CANCEL_DECAY_MS);
    return () => window.clearTimeout(id);
  }, [cancelling]);

  const state = describePathBanner({ isActive, startLabel, cancelling });
  if (!state) return null;

  const isCancelled = state.phase === "cancelled";

  if (!isCancelled && startNodeId && isPathEndFieldUp({ ...useInteractivePathStore.getState(), isActive, startNodeId })) {
    return <PathEndField key={startNodeId} startId={startNodeId} startLabel={startLabel ?? startNodeId} onCancel={cancel} className={className} />;
  }

  return (
    <div
      role="status"
      className={cn(
        "pointer-events-auto flex max-w-full items-center gap-2 rounded-full border py-1.5 pl-3 pr-1.5 text-[12px] shadow-lg shadow-black/40 backdrop-blur-sm transition-opacity",
        isCancelled
          ? "border-slate-600/40 bg-slate-900/80 text-slate-400"
          : "border-violet-400/40 bg-slate-900/90 text-violet-100",
        className
      )}
    >
      <Route
        className={cn("h-3.5 w-3.5 shrink-0", isCancelled ? "text-slate-500" : "text-violet-300")}
      />
      <span className="min-w-0 truncate" title={state.message}>
        {state.message}
      </span>
      {!isCancelled && (
        <button
          type="button"
          onClick={cancel}
          aria-label="Cancel path mode"
          className="shrink-0 rounded-full p-1 text-violet-200/80 transition-colors hover:bg-violet-500/20 hover:text-violet-100"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
};
