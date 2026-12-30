import * as React from "react";

import { PHONE_TAP_44 } from "@/shared/lib/phoneHitArea";
import { cn } from "@/shared/lib/utils";

export interface SwitchProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange"> {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}

const Switch = React.forwardRef<HTMLButtonElement, SwitchProps>(
  ({ checked = false, onCheckedChange, className, disabled, onClick, ...props }, ref) => {
    const handleClick: React.MouseEventHandler<HTMLButtonElement> = (event) => {
      onClick?.(event);
      if (event.defaultPrevented || disabled) {
        return;
      }
      onCheckedChange?.(!checked);
    };

    return (
      <button
        ref={ref}
        type="button"
        role="switch"
        aria-checked={checked}
        data-state={checked ? "checked" : "unchecked"}
        disabled={disabled}
        className={cn(
          // justify-start p-0: a host app that centres and pads its buttons would push the knob out of the track.
          "peer inline-flex h-5 w-9 shrink-0 items-center justify-start rounded-full border border-transparent p-0 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
          PHONE_TAP_44,
          checked ? "bg-primary" : "bg-slate-700",
          className
        )}
        onClick={handleClick}
        {...props}
      >
        <span
          data-state={checked ? "checked" : "unchecked"}
          className={cn(
            // A card-white knob: reads on the ink track (on) and the pale rule track (off).
            "pointer-events-none block h-4 w-4 rounded-full bg-card shadow transition-transform",
            checked ? "translate-x-4" : "translate-x-0.5"
          )}
        />
      </button>
    );
  }
);
Switch.displayName = "Switch";

export { Switch };
