import { Minus, ChevronDown } from "lucide-react";
import * as React from "react";

import { cn } from "@/shared/lib/utils";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/primitives/alert";
import { Button, type ButtonProps } from "@/shared/ui/primitives/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/ui/primitives/collapsible";
import { IconButton } from "@/shared/ui/primitives/icon-button";

type PanelTone = "info" | "warning" | "error";

const PanelMeta = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("min-w-0 overflow-visible text-xs text-muted-foreground", className)}
    data-panel-interactive="true"
    {...props}
  />
);

interface PanelActionButtonProps extends ButtonProps {
  active?: boolean;
  activeClassName?: string;
}

const PanelActionButton = React.forwardRef<
  HTMLButtonElement,
  PanelActionButtonProps
>(({ className, variant = "ghost", size = "sm", active, activeClassName, ...props }, ref) => (
  <Button
    ref={ref}
    variant={variant}
    size={size}
    data-panel-interactive="true"
    className={cn(
      "rounded-full border border-foreground/15 bg-foreground/5 text-foreground shadow-sm transition hover:bg-foreground/10 hover:text-foreground",
      active && "border-foreground/30 bg-foreground/15 text-foreground",
      active && activeClassName,
      className
    )}
    {...props}
  />
));
PanelActionButton.displayName = "PanelActionButton";

interface PanelHeaderProps {
  kicker?: string;
  title?: string;
  description?: string;
  meta?: React.ReactNode;
  onClose?: () => void;
  className?: string;
}

export const PanelHeader = ({
  kicker,
  title,
  description,
  meta,
  onClose,
  className,
}: PanelHeaderProps) => (
  <div
    className={cn("panel-drag-handle flex w-full items-center gap-3", className)}
    onDoubleClick={onClose ? () => onClose() : undefined}
  >
    <div className="min-w-0 flex-1 select-none">
      {(kicker || title) && (
        <div className="flex items-baseline gap-2">
          {kicker ? (
            <p className="whitespace-nowrap text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
              {kicker}
            </p>
          ) : null}
          {title ? (
            <h2 className="truncate text-sm font-semibold leading-tight text-foreground sm:text-base">
              {title}
            </h2>
          ) : null}
        </div>
      )}
      {description ? (
        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{description}</p>
      ) : null}
    </div>
    <div className="flex shrink-0 items-center gap-2">
      {meta ? <PanelMeta>{meta}</PanelMeta> : null}
      {onClose ? (
        <IconButton
          icon={Minus}
          label="Minimize panel"
          size="sm"
          round
          onMouseDown={(event) => event.stopPropagation()}
          onClick={onClose}
        />
      ) : null}
    </div>
  </div>
);

interface PanelSectionProps {
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  collapsible?: boolean;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const PanelSectionCard = ({
  title,
  description,
  actions,
  children,
  className,
  contentClassName,
  collapsible = false,
  open,
  defaultOpen,
  onOpenChange,
}: PanelSectionProps) => {
  const header = (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        {title ? <div className="text-xs font-semibold text-foreground">{title}</div> : null}
        {description ? (
          <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="shrink-0" data-panel-interactive="true">{actions}</div> : null}
    </div>
  );

  if (!collapsible) {
    return (
      <div className={cn("rounded-xl border border-foreground/10 bg-card/60 p-3", className)}>
        {(title || description || actions) ? <div className="mb-3">{header}</div> : null}
        <div className={cn("flex flex-col gap-3", contentClassName)}>{children}</div>
      </div>
    );
  }

  return (
    <Collapsible open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      <div className={cn("rounded-xl border border-foreground/10 bg-card/60", className)}>
        <CollapsibleTrigger
          className="flex h-auto w-full items-start justify-between gap-3 whitespace-normal px-3 py-2 text-left transition hover:bg-foreground/5"
          data-panel-interactive="true"
        >
          <div className="min-w-0 flex-1">{header}</div>
          <ChevronDown
            className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className={cn("flex flex-col gap-3 border-t border-foreground/10 px-3 py-3", contentClassName)}>
            {children}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
};

export const PanelSection = PanelSectionCard;

export const PanelNotice = ({
  tone = "info",
  title,
  children,
  className,
}: {
  tone?: PanelTone;
  title?: string;
  children: React.ReactNode;
  className?: string;
}) => {
  const variant =
    tone === "error" ? "destructive" : tone === "warning" ? "warning" : "default";

  return (
    <Alert variant={variant} className={className}>
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
};

export const PanelEmptyState = ({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) => (
  <EmptyState
    variant="panel"
    title={title}
    description={description}
    action={action}
    className={className}
  />
);

// Panel Primitives Normalization
export { LabeledControl as PanelField } from "./controls";
export { PanelEmptyState as PanelEmpty };

const PanelAction = React.forwardRef<
  HTMLButtonElement,
  ButtonProps
>(({ className, variant = "ghost", size = "sm", ...props }, ref) => (
  <Button
    ref={ref}
    variant={variant}
    size={size}
    data-panel-interactive="true"
    className={cn(
      "h-7 rounded-md border border-foreground/15 bg-foreground/5 px-2.5 py-1 text-[10px] text-foreground shadow-sm transition hover:bg-foreground/10 hover:text-foreground",
      className
    )}
    {...props}
  />
));
PanelAction.displayName = "PanelAction";

export const PanelToolbar = ({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("flex items-center gap-2", className)}
    {...props}
  >
    {children}
  </div>
);

