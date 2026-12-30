import * as React from "react";

import { cn } from "@/shared/lib/utils";
import { Button, type ButtonProps } from "@/shared/ui/primitives/button";
import { Input } from "@/shared/ui/primitives/input";
import { Select } from "@/shared/ui/primitives/select";
import { Slider } from "@/shared/ui/primitives/slider";
import { Switch } from "@/shared/ui/primitives/switch";
import { Textarea } from "@/shared/ui/primitives/textarea";

export const LabeledControl = ({
  label,
  hint,
  valueSlot,
  children,
  className,
}: {
  label: string;
  hint?: React.ReactNode;
  valueSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) => (
  <div className={cn("flex flex-col gap-2", className)}>
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <label className="text-xs font-semibold text-slate-300">{label}</label>
        {hint ? (
          <div className="mt-1 text-[10px] leading-relaxed text-slate-500">{hint}</div>
        ) : null}
      </div>
      {valueSlot ? <div className="shrink-0">{valueSlot}</div> : null}
    </div>
    {children}
  </div>
);

export const SwitchField = ({
  label,
  checked,
  onCheckedChange,
  description,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  description?: string;
}) => (
  <LabeledControl
    label={label}
    hint={description}
    valueSlot={<Switch checked={checked} onCheckedChange={onCheckedChange} />}
  >
    <div />
  </LabeledControl>
);

export const SliderField = ({
  label,
  value,
  min,
  max,
  step = 0.01,
  onValueChange,
  description,
  formatValue,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onValueChange: (value: number[]) => void;
  description?: string;
  formatValue?: (value: number) => string;
}) => (
  <LabeledControl
    label={label}
    hint={description}
    valueSlot={
      <span className="font-mono text-xs text-muted-foreground">
        {formatValue ? formatValue(value) : value.toFixed(step < 1 ? 2 : 0)}
      </span>
    }
  >
    <Slider
      thumbLabel={label}
      value={[value]}
      onValueChange={onValueChange}
      min={min}
      max={max}
      step={step}
    />
  </LabeledControl>
);

interface TextFieldBaseProps {
  label?: string;
  value: string;
  onChange?: (next: string) => void;
  onCommit?: (next: string) => void;
  placeholder?: string;
  description?: string;
  debounceMs?: number;
  className?: string;
  inputClassName?: string;
  multiline?: boolean;
  mono?: boolean;
  disabled?: boolean;
}

export const TextField = ({
  label,
  value,
  onChange,
  onCommit,
  placeholder,
  description,
  debounceMs = 250,
  className,
  inputClassName,
  multiline = false,
  mono = false,
  disabled = false,
}: TextFieldBaseProps) => {
  const [draft, setDraft] = React.useState(value);

  React.useEffect(() => {
    setDraft(value);
  }, [value]);

  React.useEffect(() => {
    if (!onCommit || draft === value) {
      return;
    }
    const timeout = window.setTimeout(() => onCommit(draft), debounceMs);
    return () => window.clearTimeout(timeout);
  }, [debounceMs, draft, onCommit, value]);

  const commonProps = {
    value: draft,
    placeholder,
    disabled,
    "data-panel-interactive": "true" as const,
    className: cn(
      mono && "font-mono text-[11px]",
      multiline ? "min-h-[96px]" : "h-8",
      inputClassName
    ),
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const next = event.target.value;
      setDraft(next);
      onChange?.(next);
    },
    onBlur: () => onCommit?.(draft),
  };

  const field = multiline ? (
    <Textarea {...commonProps} />
  ) : (
    <Input
      {...commonProps}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          onCommit?.(draft);
        }
      }}
    />
  );

  if (!label && !description) {
    return <div className={className}>{field}</div>;
  }

  return (
    <LabeledControl label={label ?? ""} hint={description} className={className}>
      {field}
    </LabeledControl>
  );
};

export const SelectField = ({
  label,
  value,
  onChange,
  options,
  description,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ label: string; value: string }>;
  description?: string;
}) => (
  <LabeledControl label={label} hint={description}>
    <Select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      data-panel-interactive="true"
      className="h-8 text-[11px]"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </Select>
  </LabeledControl>
);

export const NumericField = ({
  label,
  value,
  onChange,
  onBlur,
  description,
  placeholder,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  description?: string;
  placeholder?: string;
  className?: string;
}) => (
  <LabeledControl label={label} hint={description} className={className}>
    <Input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      value={value}
      placeholder={placeholder}
      className="font-mono"
      onChange={(event) => {
        const next = event.target.value;
        if (/^\d*$/.test(next)) {
          onChange(next);
        }
      }}
      onBlur={onBlur}
      data-panel-interactive="true"
    />
  </LabeledControl>
);

export const DangerAction = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "destructive", ...props }, ref) => (
    <Button
      ref={ref}
      variant={variant}
      data-panel-interactive="true"
      className={cn(
        "h-7 rounded-md border border-red-500/30 bg-red-500/10 px-2 py-1 text-[10px] text-red-200 hover:bg-red-500/15",
        className
      )}
      {...props}
    />
  )
);
DangerAction.displayName = "DangerAction";

export const EditableListCard = ({
  title,
  subtitle,
  actions,
  children,
  className,
  ...props
}: Omit<React.HTMLAttributes<HTMLDivElement>, "title"> & {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) => (
  <div
    className={cn("flex flex-col gap-2 rounded-md border border-white/10 bg-white/5 p-2", className)}
    {...props}
  >
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="truncate text-[11px] text-slate-200">{title}</div>
        {subtitle ? (
          <div className="truncate font-mono text-[10px] text-slate-500">{subtitle}</div>
        ) : null}
      </div>
      {actions ? <div className="shrink-0">{actions}</div> : null}
    </div>
    {children}
  </div>
);
