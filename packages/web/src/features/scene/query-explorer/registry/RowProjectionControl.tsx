import { SunDim } from "lucide-react";

import type { QueryListItem } from "./useQueryRegistry";

import { getProjectionHopBounds } from "@/entities/query/lib/projection/projectionBounds";
import {
  setSelectionProjectionHops,
  setSelectionProjectionMode,
  useSelectionProjection,
  type SelectionProjectionMode,
} from "@/entities/query/lib/projection/queryProjectionParams";
import { HopControl } from "@/features/scene/ui/HopControl";
import { cn } from "@/shared/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/shared/ui";

const PROJECTION_MODES: { value: SelectionProjectionMode; label: string; activeClass: string }[] = [
  { value: "off", label: "Off", activeClass: "bg-slate-700 text-slate-100" },
  { value: "dim", label: "Dim", activeClass: "bg-amber-500/20 text-amber-200 ring-1 ring-inset ring-amber-400/40" },
  { value: "hide", label: "Hide", activeClass: "bg-rose-500/20 text-rose-200 ring-1 ring-inset ring-rose-400/40" },
];

interface RowProjectionControlProps {
  item: QueryListItem;
}

/** Dims or hides the graph outside this row's N-hop neighborhood; `useProjectionQuerySync` derives the neighborhood from the row's resolved nodes. */
export const RowProjectionControl = ({ item }: RowProjectionControlProps) => {
  const projection = useSelectionProjection(item.id);
  const mode = projection?.mode ?? "off";
  const hops = projection?.hops ?? 2;
  const active = mode !== "off";
  const bounds = getProjectionHopBounds();

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "h-6 w-6 shrink-0 rounded p-0.5 transition-colors hover:bg-slate-800",
            active
              ? mode === "hide"
                ? "text-rose-400"
                : "text-amber-400"
              : "text-slate-600 opacity-0 group-hover:opacity-100"
          )}
          title={
            active
              ? `Projection: ${mode} · ${hops} hop${hops === 1 ? "" : "s"}`
              : "Project neighborhood (dim / hide the rest)"
          }
          aria-label="Per-selection projection"
        >
          <SunDim className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={4}
        className="w-44 border-slate-700 bg-slate-900 p-2 text-slate-200 shadow-xl shadow-black/50"
      >
        <div className="pb-1.5 text-[9px] font-semibold uppercase tracking-wider text-slate-500">
          Project around this set
        </div>
        <div className="flex gap-1">
          {PROJECTION_MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              onClick={() => setSelectionProjectionMode(item.id, m.value)}
              className={cn(
                "flex-1 rounded px-1.5 py-1 text-[10px] font-medium transition-colors",
                mode === m.value
                  ? m.activeClass
                  : "text-slate-400 hover:bg-slate-800"
              )}
            >
              {m.label}
            </button>
          ))}
        </div>
        {active && (
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-500">Hops</span>
            <HopControl
              value={hops}
              onValueChange={(v) => setSelectionProjectionHops(item.id, v)}
              min={bounds.min}
              max={bounds.max}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
};
