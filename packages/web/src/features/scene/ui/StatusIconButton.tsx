import { forwardRef, type ReactNode } from "react";

import { PHONE_HIT_AREA } from "@/shared/lib/phoneHitArea";
import { cn } from "@/shared/lib/utils";
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
  type ButtonProps,
} from "@/shared/ui";

// Standard active accent for binary toggle chrome; consumers can opt out via `activeClassName`.
const DEFAULT_ACTIVE_CLASSNAME = "bg-violet-500 text-white hover:bg-violet-600";

type StatusIconButtonProps = Omit<ButtonProps, "size"> & {
  active?: boolean;
  activeClassName?: string;
  inactiveClassName?: string;
  size?: "sm" | "md";
  /** Radix tooltip content; when set, wraps the button in a Tooltip. Omit for a bare button. */
  tooltip?: ReactNode;
};

/** The button's box per size; the layout corner's pause is `sm` (read by `chromeBudget.test.ts`). */
export const STATUS_ICON_BUTTON_SIZE_CLASSES: Record<NonNullable<StatusIconButtonProps["size"]>, string> = {
  sm: "h-8 w-8",
  md: "h-9 w-9",
};

export const StatusIconButton = forwardRef<HTMLButtonElement, StatusIconButtonProps>(
  (
    {
      active,
      activeClassName,
      inactiveClassName,
      size = "sm",
      className,
      type,
      tooltip,
      ...props
    },
    ref
  ) => {
    const stateClassName =
      active === undefined
        ? ""
        : active
          ? activeClassName ?? DEFAULT_ACTIVE_CLASSNAME
          : inactiveClassName ?? "";

    const button = (
      <Button
        ref={ref}
        type={type ?? "button"}
        variant="ghost"
        size="icon"
        aria-label={props["aria-label"] ?? props.title}
        className={cn(
          "rounded-full transition-colors",
          PHONE_HIT_AREA,
          STATUS_ICON_BUTTON_SIZE_CLASSES[size],
          stateClassName,
          className
        )}
        {...props}
      />
    );

    if (tooltip === undefined) {
      return button;
    }

    return (
      <TooltipProvider delayDuration={300}>
        <Tooltip>
          <TooltipTrigger asChild>{button}</TooltipTrigger>
          <TooltipContent
            side="bottom"
            className="border-white/15 bg-slate-900/95 text-white backdrop-blur-sm"
          >
            {tooltip}
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }
);

StatusIconButton.displayName = "StatusIconButton";
