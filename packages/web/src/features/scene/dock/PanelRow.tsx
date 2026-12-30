import { Check } from "lucide-react";
import { useId } from "react";

import { cn } from "@/shared/lib/utils";

/** `compact` for a pointer (the corner's popover), `touch` for a finger (the phone's Panels list). */
export type PanelRowDensity = "compact" | "touch";

const DENSITY: Record<PanelRowDensity, string> = {
  compact: "min-h-8 py-1 text-sm",
  touch: "min-h-[44px] py-1.5 text-base",
};

/**
 * One Panel in a list of Panels: a checkbox named by the Panel's label, ticked while it is open, with
 * `hint` as its tooltip and accessible description. A row with `unavailable` is disabled and that is
 * its hint; a finger has no tooltip, so at `touch` density the reason shows under the label too.
 */
export const PanelRow = ({
  label,
  hint,
  unavailable,
  checked,
  density,
  onToggle,
}: {
  label: string;
  hint?: string;
  unavailable?: string;
  checked: boolean;
  density: PanelRowDensity;
  onToggle: () => void;
}) => {
  const hintId = useId();
  const description = unavailable ?? hint;
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-describedby={description ? hintId : undefined}
        disabled={unavailable !== undefined}
        title={description}
        onClick={onToggle}
        className={cn(
          "flex w-full touch-manipulation items-center justify-start gap-2 rounded-md px-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
          DENSITY[density],
          checked ? "text-foreground" : "text-muted-foreground",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
            checked ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground",
          )}
        >
          {checked ? <Check className="h-3 w-3" /> : null}
        </span>
        <span className="flex min-w-0 flex-col">
          {label}
          {/* Out of the name (aria-hidden), and still the description the button points at. */}
          {description ? (
            <span
              id={hintId}
              aria-hidden="true"
              className={density === "touch" && unavailable ? "text-xs" : "hidden"}
            >
              {description}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
};
