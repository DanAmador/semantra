import type { LucideIcon } from "lucide-react";
import * as React from "react";

import { cn } from "@/shared/lib/utils";

export type EmptyStateVariant = "panel" | "page" | "inline";

export interface EmptyStateProps {
  /** Optional leading icon, rendered above the title. */
  icon?: LucideIcon;
  title?: string;
  description?: string;
  action?: React.ReactNode;
  /** `panel` = dashed white/5 card, `page` = larger dashed slate-900/30 surface, `inline` = quiet centered text row for table/list bodies. */
  variant?: EmptyStateVariant;
  className?: string;
  /** Override the variant's default title element classes (for pixel-exact migrations). */
  titleClassName?: string;
  /** Override the variant's default description element classes (for pixel-exact migrations). */
  descriptionClassName?: string;
}

/** Single empty-state primitive with three visual variants. */
export const EmptyState = ({
  icon: Icon,
  title,
  description,
  action,
  variant = "panel",
  className,
  titleClassName,
  descriptionClassName,
}: EmptyStateProps) => {
  if (variant === "page") {
    return (
      <div
        className={cn(
          "flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-800/80 bg-slate-900/30 px-6 py-16 text-center",
          className,
        )}
      >
        {Icon ? <Icon className="mb-3 size-6 text-slate-500" /> : null}
        {title ? (
          <h3 className={titleClassName ?? "text-xl font-semibold text-slate-100"}>{title}</h3>
        ) : null}
        {description ? (
          <p className={descriptionClassName ?? "mt-2 max-w-md text-sm text-slate-400"}>
            {description}
          </p>
        ) : null}
        {action ? <div className="mt-6">{action}</div> : null}
      </div>
    );
  }

  if (variant === "inline") {
    // `inline` callers pass a fully self-contained className, so it fully replaces the
    // default (via ??) instead of merging with `cn`, which couldn't strip the default px-3.
    return (
      <div className={className ?? "px-3 py-10 text-center text-sm text-slate-500"}>
        {Icon ? <Icon className="mx-auto mb-2 size-4 text-slate-500" /> : null}
        {title ? <div className={titleClassName}>{title}</div> : null}
        {description ? (
          <p className={descriptionClassName ?? "mt-1 text-xs text-slate-500"}>{description}</p>
        ) : null}
        {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
      </div>
    );
  }

  // variant === "panel"
  return (
    <div
      className={cn(
        "rounded-xl border border-dashed border-white/10 bg-white/5 px-4 py-5 text-center",
        className,
      )}
    >
      {Icon ? <Icon className="mx-auto mb-2 size-5 text-slate-400" /> : null}
      {title ? (
        <div className={titleClassName ?? "text-sm font-semibold text-slate-100"}>{title}</div>
      ) : null}
      {description ? (
        <p className={descriptionClassName ?? "mt-1 text-xs text-slate-400"}>{description}</p>
      ) : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
};
