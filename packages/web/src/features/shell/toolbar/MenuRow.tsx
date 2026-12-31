import { useId, type ReactNode } from "react";

import { PHONE_ROW_TAP_44 } from "@/shared/lib/phoneHitArea";
import { cn } from "@/shared/lib/utils";
import { Switch } from "@/shared/ui";

/** One compact row: a short label on the left, its control on the right. */
export const Row = ({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) => (
  <div className={cn("flex min-h-8 items-center justify-between gap-3 px-2", PHONE_ROW_TAP_44)}>
    {htmlFor ? (
      <label htmlFor={htmlFor} className="shrink-0 cursor-pointer text-sm text-slate-100">
        {label}
      </label>
    ) : (
      <span className="shrink-0 text-sm text-slate-100">{label}</span>
    )}
    {children}
  </div>
);

/** A Row whose control is a switch. */
export const SwitchRow = ({
  label,
  checked,
  onCheckedChange,
  disabled,
  title,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  title?: string;
}) => {
  const id = useId();
  return (
    <Row label={label} htmlFor={id}>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} title={title} />
    </Row>
  );
};
