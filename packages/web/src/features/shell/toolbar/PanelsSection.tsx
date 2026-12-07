import { Check } from "lucide-react";

import { useSelectedNodeIds } from "@/features/interaction/state/selectedIds";
import { usePanelsMenu } from "@/features/scene/dock/usePanelsMenu";
import { INSPECTOR_PANEL_ID } from "@/features/shell/inspector/openInspector";
import { cn } from "@/shared/lib/utils";

/**
 * One short row per offered Panel (spec R28: the five everyone sees, and the three Developer tools adds); the description
 * stays as a tooltip. The Inspector's row is disabled while there is nothing to inspect.
 * `onToggled` runs after a row's toggle (the View menu closes itself on a phone).
 */
export const PanelsSection = ({ onToggled }: { onToggled?: () => void } = {}) => {
  const { panels, isOpen, toggle } = usePanelsMenu();
  const nothingSelected = useSelectedNodeIds().size === 0;

  return (
    <ul aria-label="Panels" className="flex flex-col gap-0.5">
      {panels.map((panel) => {
        const open = isOpen(panel.id);
        const unavailable = panel.id === INSPECTOR_PANEL_ID && !open && nothingSelected;
        return (
          <li key={panel.id}>
            <button
              type="button"
              onClick={() => {
                toggle(panel.id);
                onToggled?.();
              }}
              aria-pressed={open}
              disabled={unavailable}
              title={unavailable ? "Select a node to inspect it" : panel.description}
              className={cn(
                "flex h-8 w-full touch-manipulation items-center gap-2 rounded-md px-2 text-left text-sm transition-colors hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
                open ? "text-slate-50" : "text-slate-300",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                  open ? "border-violet-400 bg-violet-500/30 text-violet-100" : "border-slate-500",
                )}
              >
                {open ? <Check className="h-3 w-3" /> : null}
              </span>
              {panel.label}
            </button>
          </li>
        );
      })}
    </ul>
  );
};
