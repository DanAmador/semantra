import { Activity, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { useSimulationStore } from "@/features/scene/graph/simulation/state";
import { lastKnownWorkerAlphaRef } from "@/features/scene/graph/simulation/worker/workerHandle";
import { StatusIconButton } from "@/features/scene/ui/StatusIconButton";
import { useThemeStore, type ThemeName } from "@/shared/lib/theme/themeStore";
import { cancelAnimationFrame, requestAnimationFrame } from "@/shared/lib/timers";
import { cn } from "@/shared/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/shared/ui";

/** The pause button's two ends per theme: settled (or paused), and hot. */
const TOGGLE_RAMP: Record<ThemeName, { rest: readonly [number, number, number]; hot: readonly [number, number, number] }> = {
  // A quiet paper wash, then the signal.
  light: { rest: [235, 232, 224], hot: [224, 72, 42] },
  // A quiet ink step (#34322b), then the lifted signal (#eb5a3c).
  dark: { rest: [52, 50, 43], hot: [235, 90, 60] },
};

/**
 * The pause button's fill by live worker alpha (#128, #131): a quiet wash when
 * settled or paused, the signal while the layout is hot. The icon
 * (`text-white`, the theme's foreground) reads on both ends in both themes:
 * ink on paper 4.5:1 or more; paper on ink 10:1 at rest and 3:1 at the hottest.
 */
export const simulationToggleColor = (enabled: boolean, alpha: number, theme: ThemeName = "light"): string => {
  const { rest, hot } = TOGGLE_RAMP[theme];
  const t = enabled ? Math.min(1, Math.max(0, alpha)) : 0;
  const [r, g, b] = rest.map((c, i) => Math.round(c + (hot[i] - c) * t));
  return `rgb(${r}, ${g}, ${b})`;
};

export const SimulationToggle = ({ className }: { className?: string } = {}) => {
  const { enabled, setEnabled, simulationLayout } = useSimulationStore(
    useShallow((state) => ({
      enabled: state.enabled,
      setEnabled: state.setEnabled,
      simulationLayout: state.simulationLayout,
    })),
  );
  const [alpha, setAlpha] = useState(0);
  const alphaRequestRef = useRef<number | null>(null);

  useEffect(() => {
    if (!simulationLayout) {
      setAlpha(0);
      return;
    }

    const updateAlpha = () => {
      // The physics run in the worker; so read
      // the last alpha the worker actually reported instead.
      setAlpha(lastKnownWorkerAlphaRef.current);
      alphaRequestRef.current = requestAnimationFrame(updateAlpha);
    };

    alphaRequestRef.current = requestAnimationFrame(updateAlpha);

    return () => {
      if (alphaRequestRef.current !== null) {
        cancelAnimationFrame(alphaRequestRef.current);
      }
    };
  }, [simulationLayout]);

  const isRunning = alpha > 0.001;
  const theme = useThemeStore((state) => state.theme);
  const lerpedColor = useMemo(() => simulationToggleColor(enabled, alpha, theme), [enabled, alpha, theme]);
  const statusText = enabled ? (isRunning ? "RUNNING" : "SETTLED") : "OFF";
  const handleToggle = useCallback(() => {
    setEnabled(!enabled);
  }, [enabled, setEnabled]);

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <StatusIconButton
              onClick={handleToggle}
              aria-label={enabled ? "Pause simulation" : "Resume simulation"}
              className={cn("text-white hover:opacity-90 transition-all", className)}
              style={{
                backgroundColor: lerpedColor,
              }}
            >
              {enabled ? <Pause size={16} /> : <Play size={16} />}
            </StatusIconButton>
          </span>
        </TooltipTrigger>
        <TooltipContent
          side="bottom"
          className="max-w-[200px] text-xs bg-slate-950/95 backdrop-blur-sm border-white/20 text-slate-100"
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                Simulation
              </span>
              <span
                className={cn(
                  "text-xs font-mono font-medium",
                  isRunning ? "text-violet-300" : "text-slate-300",
                )}
              >
                {statusText}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Activity
                size={12}
                className={cn(
                  "transition-colors",
                  isRunning
                    ? "text-violet-300 animate-pulse"
                    : "text-slate-300",
                )}
              />
              <span className="text-xs font-mono font-bold text-slate-100">
                {alpha.toFixed(3)}
              </span>
            </div>
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};
