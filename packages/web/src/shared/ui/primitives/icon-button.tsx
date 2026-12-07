import { cva, type VariantProps } from "class-variance-authority"
import type { LucideIcon } from "lucide-react"
import * as React from "react"

import { Button, type ButtonProps } from "./button"

import { cn } from "@/shared/lib/utils"


/** Compact square icon-only button; wraps `Button` for identical focus/disabled/transition states, adding the sizing/tone scale and an accessible label. */
const iconButtonVariants = cva("shrink-0 rounded-md p-0", {
  variants: {
    size: {
      xs: "h-5 w-5",
      sm: "h-6 w-6",
      md: "h-7 w-7",
    },
    tone: {
      default: "text-muted-foreground hover:text-foreground hover:bg-foreground/10",
      violet: "text-foreground hover:bg-primary/10",
      danger: "text-muted-foreground hover:text-red-400 hover:bg-red-950/20",
    },
    active: {
      true: "",
      false: "",
    },
    round: {
      true: "rounded-full",
      false: "",
    },
  },
  compoundVariants: [
    {
      active: true,
      tone: "default",
      className: "text-foreground bg-primary/15 hover:bg-primary/20",
    },
    {
      active: true,
      tone: "violet",
      className: "text-foreground bg-primary/20 hover:bg-primary/30",
    },
    {
      active: true,
      tone: "danger",
      className: "text-red-300 bg-red-950/30 hover:text-red-200",
    },
  ],
  defaultVariants: {
    size: "md",
    tone: "default",
    active: false,
    round: false,
  },
})

export interface IconButtonProps
  extends Omit<ButtonProps, "size" | "children">,
    Omit<VariantProps<typeof iconButtonVariants>, "active"> {
  icon: LucideIcon
  /** Required; becomes both `aria-label` and the native tooltip `title`. */
  label: string
  /** Visually mark this button as the active/selected state. */
  active?: boolean
  /** Extra classes applied to the rendered icon glyph. */
  iconClassName?: string
}

const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    {
      icon: Icon,
      label,
      size,
      tone,
      active = false,
      round,
      className,
      iconClassName,
      variant = "ghost",
      title,
      ...props
    },
    ref
  ) => {
    return (
      <Button
        ref={ref}
        type="button"
        variant={variant}
        aria-label={label}
        title={title ?? label}
        className={cn(iconButtonVariants({ size, tone, active, round }), className)}
        {...props}
      >
        <Icon className={cn("h-3.5 w-3.5", iconClassName)} />
      </Button>
    )
  }
)
IconButton.displayName = "IconButton"

export { IconButton, iconButtonVariants }
