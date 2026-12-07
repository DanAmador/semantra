import * as React from "react";

import { cn } from "@/shared/lib/utils";
import { EmptyState } from "@/shared/ui/EmptyState";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/shared/ui/primitives/alert";
import { Button, type ButtonProps } from "@/shared/ui/primitives/button";
import { Skeleton } from "@/shared/ui/primitives/skeleton";

interface WorkspaceStateProps {
  kind: "loading" | "empty" | "error";
  title?: string;
  description?: string;
  action?: React.ReactNode;
  message?: React.ReactNode;
  className?: string;
  skeletonClassName?: string;
}

export const WorkspaceState = ({
  kind,
  title,
  description,
  action,
  message,
  className,
  skeletonClassName,
}: WorkspaceStateProps) => {
  if (kind === "loading") {
    return (
      <div className={cn("flex flex-col gap-6", className)}>
        {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
        <div className={cn("flex flex-col gap-3", skeletonClassName)}>
          <Skeleton className="h-9 w-60 rounded-full" />
          <Skeleton className="h-4 w-96 max-w-full rounded-full" />
          <div className="grid gap-6 md:grid-cols-2">
            <Skeleton className="h-40 rounded-xl border border-border/70 bg-card/40" />
            <Skeleton className="h-40 rounded-xl border border-border/70 bg-card/40" />
          </div>
        </div>
      </div>
    );
  }

  if (kind === "error") {
    return (
      <Alert variant="destructive" className={className}>
        {title ? <AlertTitle>{title}</AlertTitle> : null}
        <AlertDescription>{message ?? description}</AlertDescription>
      </Alert>
    );
  }

  return (
    <EmptyState
      variant="page"
      title={title}
      description={description}
      action={action}
      className={className}
    />
  );
};

export const FloatingToolbarButton = React.forwardRef<
  HTMLButtonElement,
  ButtonProps & { active?: boolean }
>(({ className, variant = "ghost", size = "icon", active, ...props }, ref) => (
  <Button
    ref={ref}
    variant={variant}
    size={size}
    className={cn(
      "h-9 w-9 rounded-full border border-transparent text-foreground hover:bg-accent hover:text-foreground",
      active && "border-foreground/20 bg-foreground/10 text-foreground",
      className,
    )}
    {...props}
  />
));
FloatingToolbarButton.displayName = "FloatingToolbarButton";

export const ToolbarGroup = ({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) => (
  <div
    className={cn(
      "flex items-center gap-0.5 rounded-md border border-foreground/10 bg-foreground/5 p-0.5",
      className,
    )}
  >
    {children}
  </div>
);

type ResultTone = "neutral" | "warning" | "sky" | "emerald";

const RESULT_TONE_CLASSES: Record<ResultTone, string> = {
  neutral:
    "border-foreground/10 bg-foreground/5 text-foreground hover:border-foreground/20 hover:bg-foreground/10",
  warning:
    "border-signal/30 bg-signal/5 text-foreground hover:border-signal/50 hover:bg-signal/10",
  sky: "border-sky-400/30 bg-sky-100/5 text-sky-50 hover:border-sky-400/50 hover:bg-sky-100/10",
  emerald:
    "border-emerald-400/30 bg-emerald-100/5 text-emerald-50 hover:border-emerald-400/50 hover:bg-emerald-100/10",
};

export const ResultRow = ({
  title,
  subtitle,
  meta,
  icon,
  tone = "neutral",
  active = false,
  className,
  onClick,
  ...props
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  meta?: React.ReactNode;
  icon?: React.ReactNode;
  tone?: ResultTone;
  active?: boolean;
  className?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "title">) => (
  <button
    type="button"
    className={cn(
      "flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm shadow-sm transition",
      RESULT_TONE_CLASSES[tone],
      active && "border-foreground/30 bg-foreground/15",
      className,
    )}
    onClick={onClick}
    {...props}
  >
    {icon ? <div className="shrink-0">{icon}</div> : null}
    <div className="min-w-0 flex-1">
      <div className="truncate text-xs font-semibold leading-tight">
        {title}
      </div>
      {subtitle ? (
        <div className="mt-0.5 truncate text-[10px] text-current/70">
          {subtitle}
        </div>
      ) : null}
    </div>
  </button>
);

export const TagToggleChip = ({
  label,
  count,
  icon,
  accentColor,
  tone = "neutral",
  active,
  className,
  onPressedChange,
  style,
  ...props
}: {
  label: React.ReactNode;
  count?: number;
  icon?: React.ReactNode;
  accentColor?: string;
  tone?: ResultTone;
  active: boolean;
  className?: string;
  onPressedChange: (pressed: boolean) => void;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick">) => {
  const accentStyle: React.CSSProperties | undefined = accentColor
    ? {
        borderColor: active ? accentColor : `${accentColor}80`,
        backgroundColor: active ? `${accentColor}24` : `${accentColor}12`,
        boxShadow: active ? `0 0 0 1px ${accentColor}30` : undefined,
      }
    : undefined;

  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-left shadow-sm transition",
        RESULT_TONE_CLASSES[tone],
        active && "border-foreground/30 bg-foreground/15",
        className,
      )}
      style={{ ...accentStyle, ...style }}
      onClick={() => onPressedChange(!active)}
      {...props}
    >
      {accentColor ? (
        <span
          data-accent-swatch="true"
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-full border border-foreground/25 shadow-sm"
          style={{ backgroundColor: accentColor }}
        />
      ) : null}
      {icon ? <div className="shrink-0">{icon}</div> : null}
      <div className="min-w-0 flex-1">
        <div className="truncate text-xs font-semibold">{label}</div>
        {typeof count === "number" ? (
          <div className="mt-0.5 text-[10px] text-current/70">
            {count} {count === 1 ? "item" : "items"}
          </div>
        ) : null}
      </div>
    </button>
  );
};
