import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/shared/lib/utils";
import {
  DangerAction,
  EditableListCard,
  LabeledControl,
  PanelSection,
 Button } from "@/shared/ui";

export const ForceEditorCard = ({
  title,
  actions,
  children,
  className,
  contentClassName,
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) => (
  <PanelSection
    title={title}
    actions={actions}
    className={cn("mt-2 rounded-lg bg-card/40", className)}
    contentClassName={cn("flex flex-col gap-3", contentClassName)}
  >
    {children}
  </PanelSection>
);

export const Subsection = ({
  title,
  actions,
  children,
  contentClassName,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  contentClassName?: string;
}) => (
  <PanelSection
    title={title}
    actions={actions}
    className="border-t border-foreground/10 bg-transparent p-0 shadow-none"
    contentClassName={cn("flex flex-col gap-3 pt-2", contentClassName)}
  >
    {children}
  </PanelSection>
);

export const CollapsibleControlSection = ({
  title,
  open,
  onOpenChange,
  children,
  description,
}: {
  title: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  description?: string;
}) => (
  <PanelSection
    title={title}
    description={description}
    collapsible
    open={open}
    onOpenChange={onOpenChange}
    className="rounded-xl"
    contentClassName="flex flex-col gap-4"
  >
    {children}
  </PanelSection>
);

export const ActionChipButton = ({
  active,
  tone = "default",
  className,
  ...props
}: ComponentProps<typeof Button> & {
  active?: boolean;
  tone?: "default" | "success" | "accent";
}) => (
  <Button
    variant="ghost"
    size="sm"
    data-panel-interactive="true"
    className={cn(
      "h-6 rounded-md border px-2 py-0.5 text-2xs",
      active
        ? tone === "success"
          ? "border-green-500/40 bg-green-500/10 text-green-200 hover:bg-green-500/15"
          : tone === "accent"
            ? "border-primary/40 bg-primary/10 text-primary hover:bg-primary/15"
            : "border-foreground/30 bg-foreground/15 text-foreground hover:bg-foreground/20"
        : "border-foreground/15 bg-foreground/5 text-foreground hover:bg-foreground/10",
      className,
    )}
    {...props}
  />
);

export const ActionRow = ({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) => (
  <div className={cn("flex items-center gap-2", className)}>{children}</div>
);

export const ControlGrid = ({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) => <div className={cn("grid grid-cols-2 gap-3", className)}>{children}</div>;

export const PresetSummary = ({
  label,
  description,
  isDirty,
}: {
  label: string;
  description?: string;
  isDirty: boolean;
}) => (
  <LabeledControl
    label="Preset"
    valueSlot={
      <div className="flex items-center gap-2">
        {isDirty ? (
          <span className="rounded border border-signal/40 bg-signal/10 px-1.5 py-0.5 text-2xs font-semibold text-signal">
            Modified
          </span>
        ) : null}
      </div>
    }
    hint={
      <>
        {description ? <span>{description}</span> : null}
        <span className="block italic text-muted-foreground">
          Use the switcher in the bottom right corner to change modes
        </span>
      </>
    }
  >
    <span className="text-xs text-muted-foreground">{label}</span>
  </LabeledControl>
);

export const SinkCard = ({
  id,
  onDelete,
  children,
}: {
  id: string;
  onDelete: () => void;
  children: ReactNode;
}) => (
  <EditableListCard
    title={<span className="font-mono">{id}</span>}
    actions={<DangerAction onClick={onDelete}>Delete</DangerAction>}
  >
    {children}
  </EditableListCard>
);
