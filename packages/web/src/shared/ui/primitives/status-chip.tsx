import { cva, type VariantProps } from "class-variance-authority"
import { Loader2, type LucideIcon } from "lucide-react"
import * as React from "react"

import { cn } from "@/shared/lib/utils"

/**
 * Semantic tone scale for compact inline status indicators (pipeline runs, job states, connector
 * health, etc). `sky` is a distinct blue "running" tone kept separate from `info`'s accent meaning.
 * `chrome: "bare"` drops the bordered pill chrome for borderless badges that supply their own shape.
 */
const statusChipVariants = cva(
  "inline-flex items-center gap-1 text-[11px]",
  {
    variants: {
      tone: {
        success: "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
        warning: "border-signal/30 bg-signal/10 text-signal",
        error: "border-rose-500/30 bg-rose-500/10 text-rose-200",
        pending: "border-border bg-card/60 text-muted-foreground",
        info: "border-primary/30 bg-primary/10 text-foreground",
        neutral: "border-border bg-card/60 text-muted-foreground",
        sky: "border-sky-500/30 bg-sky-500/10 text-sky-300",
      },
      chrome: {
        solid: "rounded-md border px-2 py-0.5",
        bare: "",
      },
    },
    defaultVariants: {
      tone: "neutral",
      chrome: "solid",
    },
  },
)

export interface StatusChipProps
  extends Omit<React.HTMLAttributes<HTMLSpanElement>, "children">,
    VariantProps<typeof statusChipVariants> {
  /** Leading glyph. Ignored (replaced by a spinner) when `spinning` is set. */
  icon?: LucideIcon
  label: React.ReactNode
  /** Renders `Loader2` with `animate-spin` instead of `icon`. */
  spinning?: boolean
  /** Extra classes applied to the rendered icon glyph (mirrors IconButton's `iconClassName`). */
  iconClassName?: string
}

function StatusChip({
  className,
  tone,
  chrome,
  icon: Icon,
  label,
  spinning,
  iconClassName,
  ...props
}: StatusChipProps) {
  const GlyphIcon = spinning ? Loader2 : Icon
  return (
    <span className={cn(statusChipVariants({ tone, chrome }), className)} {...props}>
      {GlyphIcon && (
        <GlyphIcon
          className={cn("h-2.5 w-2.5 shrink-0", spinning && "animate-spin", iconClassName)}
        />
      )}
      {label}
    </span>
  )
}

export { StatusChip, statusChipVariants }
